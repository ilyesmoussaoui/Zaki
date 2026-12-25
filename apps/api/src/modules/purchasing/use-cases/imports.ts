import type { $Enums, TenantTx } from '../../../platform/database/index.js';
import { AppError, type ValidationScope } from '../../../platform/kernel/index.js';
import {
  D,
  dateColumn,
  dateOrNull,
  text4,
  ZERO,
  type Exact,
} from '../../catalog-colisage/index.js';
import type { ImportAccounts, PostedPurchase, Purchases } from '../contract.js';
import type { PurchasingDeps } from '../ports.js';
import * as repo from '../repository.js';
import { addDays, rulesFor } from './documents.js';
import { announce, checkSupplier, freeze, postDebt, recordTva } from './validate.js';

interface NewLine {
  readonly productId?: string;
  readonly packagingId?: string | null;
  readonly warehouseId?: string;
  readonly description: string;
  readonly packagingQuantity: string;
  readonly quantity: string;
  readonly amount: string;
  readonly tvaCode: string;
  readonly tvaRate: string;
  readonly landedUnitCost?: string;
  readonly lotNumber?: string | null;
  readonly productionDate?: Date | null;
  readonly expiryDate?: Date | null;
  readonly sourceLineId?: string;
}
interface NewDocument {
  readonly type: Extract<$Enums.PurchaseDocumentType, 'FACTURE_FOURNISSEUR' | 'AVOIR_FOURNISSEUR'>;
  readonly importFileId: string;
  readonly supplierId: string;
  readonly supplierNumber: string;
  readonly supplierDate: string;
  readonly dueDate: string | null;
  readonly warehouseId?: string;
  readonly correctsId?: string;
  readonly rulesetId: string;
  readonly notes?: string;
  readonly lines: readonly NewLine[];
  readonly taxes: readonly {
    readonly tvaCode: string;
    readonly tvaRate: string;
    readonly baseHt: string;
    readonly tvaAmount: string;
  }[];
}

/** TVA lost by an omission is an expense. Any other TVA that cannot be deducted is part of the cost. */
const OMISSIONS: ReadonlySet<$Enums.NonDeductibleReason> = new Set([
  'MISSING_IDENTITY',
  'EXPIRED',
  'CASH_OVER_LIMIT',
]);

const SOURCE_OF = { INVOICE: 'PURCHASE_DOCUMENT', CUSTOMS: 'IMPORT_CHARGE' } as const;
type Tva = Awaited<ReturnType<typeof recordTva>>;

const costOfTva = (lost: Tva['lost']): Exact =>
  lost
    .filter(({ reason }) => reason === null || !OMISSIONS.has(reason))
    .reduce<Exact>((total, { amount }) => total.plus(amount), ZERO);

/** What accounting is told, on the invoice and on the avoir that undoes it. */
const accounted = (tva: Tva, inCost: Exact, accounts: ImportAccounts) => ({
  deductible: tva.deductible,
  refused: tva.refused.minus(inCost),
  inCost: { accountCode: accounts.costAccountCode, amount: inCost },
  accountOf: (lineNo: number) => accounts.accountCodes[lineNo - 1] ?? null,
});

/** The calls of contract.ts. */
export function importedPurchases(deps: PurchasingDeps): Purchases {
  /** Writes the draft that the common steps then number, hash and freeze. */
  async function draft(tx: TenantTx, v: ValidationScope, doc: NewDocument) {
    const own = { tenantId: v.tenantId, dossierId: v.dossierId };
    const sum = (values: readonly string[]) =>
      values.reduce<Exact>((total, value) => total.plus(D(value)), ZERO);
    const totalHt = sum(doc.lines.map((line) => line.amount));
    const totalTva = sum(doc.taxes.map((tax) => tax.tvaAmount));
    const totalTtc = text4(totalHt.plus(totalTva));
    const terms = await tx.supplierAccount.findFirst({
      where: { dossierId: v.dossierId, partnerId: doc.supplierId },
    });
    const isInvoice = doc.type === 'FACTURE_FOURNISSEUR';
    const dueDate = doc.dueDate ?? addDays(doc.supplierDate, terms?.paymentTermDays ?? 0);
    const { id } = await tx.purchaseDocument.create({
      data: {
        ...own,
        type: doc.type,
        importFileId: doc.importFileId,
        partnerId: doc.supplierId,
        supplierNumber: doc.supplierNumber,
        supplierDate: dateColumn(doc.supplierDate),
        issueDate: dateColumn(v.fiscalDate),
        dueDate: isInvoice ? dateColumn(dueDate) : null,
        warehouseId: doc.warehouseId ?? null,
        correctsId: doc.correctsId ?? null,
        notes: doc.notes ?? null,
        rulesetId: doc.rulesetId,
        currencyCode: 'DZD',
        totalHt: text4(totalHt),
        totalTva: text4(totalTva),
        totalTtc,
        netPayable: totalTtc,
        createdById: v.userId,
        createdAt: v.now,
      },
      select: { id: true },
    });
    const rows = doc.lines.map(({ amount, sourceLineId, ...line }, index) => ({
      sourceLineId,
      line: {
        ...own,
        ...line,
        id: crypto.randomUUID(),
        documentId: id,
        lineNo: index + 1,
        // Of one packaging. The amount of the line is what counts.
        unitPriceHt: text4(D(amount).div(D(line.packagingQuantity))),
        lineHt: amount,
        createdAt: v.now,
      },
    }));
    await tx.purchaseDocumentLine.createMany({ data: rows.map((row) => row.line) });
    await tx.purchaseDocumentTax.createMany({
      data: doc.taxes.map((tax) => ({ ...own, ...tax, documentId: id, createdAt: v.now })),
    });
    if (doc.correctsId) {
      await tx.purchaseDocumentLink.createMany({
        data: [
          {
            ...own,
            sourceId: doc.correctsId,
            targetId: id,
            kind: 'CORRECTS',
            createdAt: v.now,
          },
        ],
      });
      await tx.purchaseLineLink.createMany({
        data: rows.flatMap(({ line, sourceLineId }) =>
          sourceLineId
            ? [
                {
                  ...own,
                  sourceLineId,
                  targetLineId: line.id,
                  quantity: line.quantity,
                  createdAt: v.now,
                },
              ]
            : [],
        ),
      });
    }
    const row = await repo.readDocument(tx, v.dossierId, id);
    await checkSupplier(tx, v, row);
    const legal = await deps.fiscal.allocateNumber(tx, v, {
      documentType: doc.type,
      issueDate: v.fiscalDate,
    });
    return { row, legal };
  }

  return {
    async receiveImport(tx, v, invoice): Promise<PostedPurchase> {
      // No tax depends on the date of a foreign invoice: the ruleset is the one of the reception.
      const rules = await deps.fiscal.rulesetOn(tx, v.fiscalDate);
      const { row, legal } = await draft(tx, v, {
        ...invoice,
        type: 'FACTURE_FOURNISSEUR',
        rulesetId: rules.id,
        lines: invoice.lines.map(({ lot, ...line }) => ({
          ...line,
          warehouseId: invoice.warehouseId,
          ...exemptOf(rules),
          lotNumber: lot?.number ?? null,
          productionDate: lot?.manufacturedOn ? dateColumn(lot.manufacturedOn) : null,
          expiryDate: lot?.expiresOn ? dateColumn(lot.expiresOn) : null,
        })),
        taxes: [],
      });
      await deps.inventory.receivePurchase(tx, v, {
        purchaseDocumentId: row.id,
        date: v.fiscalDate,
        lines: row.purchaseDocumentLines.map((line, index) => {
          const from = invoice.lines[index];
          if (!from) throw new Error('Every line was just written');
          return {
            purchaseLineId: line.id,
            productId: from.productId,
            warehouseId: invoice.warehouseId,
            quantity: from.quantity,
            packagingId: from.packagingId,
            packagingQuantity: from.packagingQuantity,
            unitCost: from.landedUnitCost,
            lots: from.lot ? [{ ...from.lot, quantity: from.quantity }] : [],
          };
        }),
      });
      const supplier = await freeze(deps, tx, v, row, legal);
      await postDebt(deps, tx, v, row, legal.number);
      await announce(tx, v, row, {
        deductible: ZERO,
        refused: ZERO,
        number: legal.number,
        supplierName: supplier.legalName,
      });
      return { id: row.id, number: legal.number };
    },

    async carryImportCost(tx, v, { purchaseDocumentId, reason, lines }) {
      const { warehouseId } = await repo.readDocument(tx, v.dossierId, purchaseDocumentId);
      if (!warehouseId) throw new Error('Imported goods were received somewhere');
      return deps.inventory.revalue(tx, v, {
        purchaseDocumentId,
        date: v.fiscalDate,
        reason,
        lines: lines.map((line) => ({ ...line, warehouseId })),
      });
    },

    async recordImportCharges(tx, v, invoice) {
      const rules = await rulesFor(deps, tx, invoice.supplierDate, null);
      const rateOf = (code: string) => {
        const found = rules.tvaRates.find((rate) => rate.code === code);
        if (!found) throw new AppError('request.invalid');
        return found.rate;
      };
      const { row, legal } = await draft(tx, v, {
        ...invoice,
        type: 'FACTURE_FOURNISSEUR',
        rulesetId: rules.id,
        lines: invoice.charges.map((charge) => ({
          ...charge,
          packagingQuantity: '1.0000',
          quantity: '1.0000',
          tvaRate: rateOf(charge.tvaCode),
        })),
        taxes: invoice.taxes.map((tax) => ({ ...tax, tvaRate: rateOf(tax.tvaCode) })),
      });
      const tva = await recordTva(deps, tx, v, row, SOURCE_OF[invoice.proof]);
      const inCost = costOfTva(tva.lost);
      const supplier = await freeze(deps, tx, v, row, legal);
      await postDebt(deps, tx, v, row, legal.number);
      await announce(tx, v, row, {
        ...accounted(tva, inCost, invoice),
        number: legal.number,
        supplierName: supplier.legalName,
      });
      return { id: row.id, number: legal.number, tvaInCost: text4(inCost) };
    },

    async cancelImportCharges(tx, v, { purchaseDocumentId, reason, proof, ...accounts }) {
      const invoice = await repo.readDocument(tx, v.dossierId, purchaseDocumentId);
      const { number, rulesetId, importFileId } = invoice;
      const isOpen = invoice.status === 'VALIDATED' && invoice.cancellationStatus === 'NONE';
      if (!isOpen || !number || !rulesetId || !importFileId) {
        throw new AppError('resource.invalid_state');
      }
      const { row, legal } = await draft(tx, v, {
        type: 'AVOIR_FOURNISSEUR',
        importFileId,
        supplierId: invoice.partnerId,
        // Nobody printed this avoir: it only undoes our own registration.
        supplierNumber: `ANN ${number}`,
        supplierDate: dateOrNull(invoice.supplierDate) ?? v.fiscalDate,
        dueDate: null,
        correctsId: invoice.id,
        rulesetId,
        notes: reason,
        lines: invoice.purchaseDocumentLines.map((line) => ({
          description: line.description,
          packagingQuantity: line.packagingQuantity.toFixed(4),
          quantity: line.quantity.toFixed(4),
          amount: line.lineHt.toFixed(4),
          tvaCode: line.tvaCode,
          tvaRate: line.tvaRate.toFixed(4),
          sourceLineId: line.id,
        })),
        taxes: invoice.purchaseDocumentTaxes.map((tax) => ({
          tvaCode: tax.tvaCode,
          tvaRate: tax.tvaRate.toFixed(4),
          baseHt: tax.baseHt.toFixed(4),
          tvaAmount: tax.tvaAmount.toFixed(4),
        })),
      });
      const tva = await recordTva(deps, tx, v, row, SOURCE_OF[proof]);
      const supplier = await freeze(deps, tx, v, row, legal);
      await tx.purchaseDocument.updateMany({
        where: { id: invoice.id },
        data: {
          creditedAmount: invoice.totalTtc.toFixed(4),
          cancellationStatus: 'CANCELLED',
        },
      });
      await postDebt(deps, tx, v, row, legal.number);
      await announce(tx, v, row, {
        ...accounted(tva, costOfTva(tva.lost), accounts),
        number: legal.number,
        supplierName: supplier.legalName,
      });
      return { id: row.id, number: legal.number };
    },
  };
}

const exemptOf = (rules: {
  readonly tvaRates: readonly { code: string; rate: string; isExempt: boolean }[];
}) => {
  const [exempt] = rules.tvaRates
    .filter((rate) => rate.isExempt)
    .toSorted((a, b) => (a.code < b.code ? -1 : 1));
  if (!exempt) throw new AppError('fiscal.ruleset_missing');
  return { tvaCode: exempt.code, tvaRate: exempt.rate };
};
