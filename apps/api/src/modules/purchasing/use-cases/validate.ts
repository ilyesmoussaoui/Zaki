import { purchaseDocumentPayload } from '@zaki/fiscal-engine';
import { recordAudit, type $Enums, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type TenantContext,
  type ValidationScope,
} from '../../../platform/kernel/index.js';
import { publishDomainEvent } from '../../../platform/outbox/index.js';
import {
  D,
  dateColumn,
  dateOrNull,
  round4,
  text4,
  ZERO,
  type Exact,
} from '../../catalog-colisage/index.js';
import { purchaseAmounts } from '../domain/amounts.js';
import type { PurchasingDeps } from '../ports.js';
import type { LegalNumber } from '../../fiscal-dz/index.js';
import type { PartnerIdentity } from '../../partners/index.js';
import * as repo from '../repository.js';
import {
  depositDocument,
  netPrice,
  openDraft,
  rulesFor,
  storeDeposits,
  view,
} from './documents.js';

type Row = repo.DocumentRow;
type Uses = ReadonlyMap<string, repo.LineUse>;

const isInvoice = (row: Row) => row.type === 'FACTURE_FOURNISSEUR';
const isAvoir = (row: Row) => row.type === 'AVOIR_FOURNISSEUR';
const isGoods = (line: repo.LineRow) => line.product?.kind === 'GOODS';
const sourceOf = (line: repo.LineRow, uses: Uses) =>
  uses.get(line.purchaseLineLinksAsTargetLine[0]?.sourceLineId ?? '');
const isReceivedHere = (row: Row, line: repo.LineRow, uses: Uses) =>
  isGoods(line) &&
  (row.type === 'BON_RECEPTION' ||
    (isInvoice(row) && sourceOf(line, uses)?.documentType !== 'BON_RECEPTION'));

/**
 * Everything a purchase does happens here, in one transaction: number, stock and cost, TVA, hash,
 * debt, and what is left of the documents before it.
 */
export async function validateDocument(
  deps: PurchasingDeps,
  id: string,
  version: number,
  ctx: TenantContext,
  tx: TenantTx,
) {
  const v = await deps.audit.begin(tx, inDossier(ctx));
  let row = await openDraft(tx, v, id, version);
  await checkSupplier(tx, v, row);
  row = await refreshRates(deps, tx, v, row);
  row = await refreshDeposits(deps, tx, v, row);
  const uses = await repo.lineUse(
    tx,
    v,
    row.purchaseDocumentLines.flatMap((line) =>
      line.purchaseLineLinksAsTargetLine.map((link) => link.sourceLineId),
    ),
  );
  checkSources(row, uses);

  const legal = await deps.fiscal.allocateNumber(tx, v, {
    documentType: row.type,
    issueDate: v.fiscalDate,
  });
  await moveStock(deps, tx, v, row, uses, legal.number);
  if (row.type !== 'BON_COMMANDE') await deps.deposits.move(tx, v, depositDocument(row));
  const tax = await recordTva(deps, tx, v, row);

  const supplier = await freeze(deps, tx, v, row, legal);

  await updateSources(tx, v, row);
  if (isInvoice(row) || isAvoir(row)) {
    await postDebt(deps, tx, v, row, legal.number);
    await announce(tx, v, row, { ...tax, number: legal.number, supplierName: supplier.legalName });
  }
  if (!isAvoir(row) && row.type !== 'BON_COMMANDE') await rememberPrices(tx, v, row);
  await recordAudit(tx, ctx, {
    action: 'purchasing.document.validated',
    entityType: 'purchase_document',
    entityId: id,
    after: { type: row.type, number: legal.number, totalTtc: row.totalTtc.toFixed(4) },
  });
  return view(deps, tx, await repo.readDocument(tx, v.dossierId, id));
}

/** Numbers, hashes and freezes a draft whose stock, cost and TVA are already written. */
export async function freeze(
  deps: PurchasingDeps,
  tx: TenantTx,
  v: ValidationScope,
  { id, type, partnerId }: Pick<Row, 'id' | 'type' | 'partnerId'>,
  legal: LegalNumber,
): Promise<PartnerIdentity> {
  const supplier = await deps.partners.identity(tx, partnerId);
  const frozen = {
    issueDate: dateColumn(v.fiscalDate),
    ...legal,
    supplierLegalName: supplier.legalName,
    supplierRc: supplier.rc,
    supplierNif: supplier.nif,
    validatedById: v.userId,
  };
  const current = await repo.readDocument(tx, v.dossierId, id);
  // The number, the date and the hash are written together, by the update below.
  const validatedAt = new Date(v.now.toISOString());
  const stamp = await deps.audit.append(tx, v, {
    type: 'PURCHASE_DOCUMENT',
    id,
    documentNumber: legal.number,
    payload: purchaseDocumentPayload(repo.recordOf({ ...current, ...frozen, validatedAt })),
  });
  await tx.purchaseDocument.updateMany({
    where: { id },
    data: {
      ...frozen,
      status: 'VALIDATED',
      validatedAt: stamp.occurredAt,
      chainId: stamp.chainId,
      sequenceNo: stamp.sequenceNo,
      prevHash: stamp.prevHash,
      recordHash: stamp.recordHash,
      ...(type === 'BON_COMMANDE' || type === 'BON_RECEPTION'
        ? { fulfilmentStatus: 'OPEN' as const }
        : {}),
      version: { increment: 1 },
    },
  });
  return supplier;
}

export async function checkSupplier(tx: TenantTx, v: ValidationScope, row: Row): Promise<void> {
  const { partnerId } = row;
  if (!isAvoir(row)) {
    const terms = await tx.supplierAccount.findFirst({
      where: { dossierId: v.dossierId, partnerId },
    });
    if (terms?.isBlocked) throw new AppError('purchasing.supplier_blocked');
  }
  if (!isInvoice(row) && !isAvoir(row)) return;
  const missing = (['supplierNumber', 'supplierDate'] as const).filter((field) => !row[field]);
  if (missing.length > 0) {
    throw new AppError('purchasing.supplier_reference_missing', {
      params: { missing: missing.join(',') },
      fields: missing.map((path) => ({ path, code: 'required' })),
    });
  }
  const twin = await tx.purchaseDocument.count({
    where: {
      dossierId: v.dossierId,
      partnerId,
      type: row.type,
      status: 'VALIDATED',
      supplierNumber: row.supplierNumber,
      // One entered wrongly and cancelled may be entered again.
      cancellationStatus: { not: 'CANCELLED' },
    },
  });
  if (twin > 0) {
    throw new AppError('purchasing.duplicate_supplier_number', {
      params: { number: row.supplierNumber ?? '' },
    });
  }
}

/** A draft may have waited while the legal rates changed. */
async function refreshRates(
  deps: PurchasingDeps,
  tx: TenantTx,
  v: ValidationScope,
  row: Row,
): Promise<Row> {
  const corrects = row.correctsId
    ? await tx.purchaseDocument.findFirst({ where: { id: row.correctsId } })
    : null;
  const day = dateOrNull(row.supplierDate) ?? v.fiscalDate;
  const legal = await rulesFor(deps, tx, day, corrects);
  if (legal.id === row.rulesetId) return row;
  const lines = row.purchaseDocumentLines;
  const amounts = purchaseAmounts(legal, {
    lines: lines.map((line) => ({
      quantity: line.packagingQuantity.toFixed(4),
      unitPriceHt: line.unitPriceHt.toFixed(4),
      discountRate: line.discountRate.toFixed(4),
      tvaCode: line.tvaCode,
    })),
    discountAmount: row.discountAmount.toFixed(4),
    supplierTva: row.purchaseDocumentTaxes.map((tax) => ({
      tvaCode: tax.tvaCode,
      tvaAmount: tax.tvaAmount.toFixed(4),
    })),
  });
  for (const [index, line] of lines.entries()) {
    const money = amounts.lines[index];
    if (money) await tx.purchaseDocumentLine.updateMany({ where: { id: line.id }, data: money });
  }
  await tx.purchaseDocumentTax.deleteMany({ where: { documentId: row.id } });
  await tx.purchaseDocumentTax.createMany({
    data: amounts.taxes.map((tax) => ({
      ...tax,
      tenantId: v.tenantId,
      dossierId: v.dossierId,
      documentId: row.id,
      createdAt: v.now,
    })),
  });
  const { totalHt, totalTva, totalTtc } = amounts;
  await tx.purchaseDocument.updateMany({
    where: { id: row.id },
    data: {
      ...{ totalHt, totalTva, totalTtc, rulesetId: legal.id },
      netPayable: text4(D(totalTtc).plus(D(row.packagingDepositTotal))),
    },
  });
  return repo.readDocument(tx, v.dossierId, row.id);
}

/** Balances and rights may have changed since the draft was saved. */
async function refreshDeposits(
  deps: PurchasingDeps,
  tx: TenantTx,
  v: ValidationScope,
  row: Row,
): Promise<Row> {
  const stored = (await deps.deposits.read(tx, [row.id])).get(row.id) ?? [];
  await storeDeposits(deps, tx, v, row.id, [...stored]);
  return repo.readDocument(tx, v.dossierId, row.id);
}

/** An invoice never bills more than was received, and an avoir never credits more than was billed. */
function checkSources(row: Row, uses: Uses): void {
  for (const line of row.purchaseDocumentLines) {
    const source = sourceOf(line, uses);
    // A supplier may deliver more than was ordered. The user was warned on the draft.
    if (!source || source.documentType === 'BON_COMMANDE') continue;
    const lineNo = line.lineNo;
    const left = source.quantity.minus(source.used);
    if ((!isAvoir(row) || row.returnsGoods) && D(line.quantity).gt(left)) {
      throw new AppError('purchasing.quantity_exceeds_source', {
        params: { lineNo, remaining: text4(left) },
      });
    }
    const credit = source.lineHt.minus(source.creditedHt);
    if (isAvoir(row) && D(line.lineHt).gt(credit)) {
      throw new AppError('purchasing.credit_exceeds_invoice', {
        params: { lineNo, remaining: text4(credit) },
      });
    }
  }
}

async function moveStock(
  deps: PurchasingDeps,
  tx: TenantTx,
  v: ValidationScope,
  row: Row,
  uses: Uses,
  number: string,
): Promise<void> {
  if (row.type === 'BON_COMMANDE') return;
  const document = { purchaseDocumentId: row.id, date: v.fiscalDate };
  const goods = row.purchaseDocumentLines.flatMap((line) => {
    if (!isGoods(line) || !line.productId || !line.warehouseId) return [];
    const { productId, warehouseId } = line;
    return [{ line, productId, warehouseId, source: sourceOf(line, uses) }];
  });
  const moveOf = ({ line, productId, warehouseId }: (typeof goods)[number]) => ({
    purchaseLineId: line.id,
    productId,
    warehouseId,
    quantity: line.quantity.toFixed(4),
    packagingId: line.packagingId,
    packagingQuantity: line.packagingQuantity.toFixed(4),
  });

  if (isAvoir(row) && row.returnsGoods) {
    if (goods.length > 0) {
      await deps.inventory.returnPurchase(tx, v, {
        ...document,
        lines: goods.map((item) => ({ ...moveOf(item), lotNumber: item.line.lotNumber })),
      });
    }
    return;
  }

  const arriving = goods.filter(({ line }) => isReceivedHere(row, line, uses));
  if (arriving.length > 0) {
    const lines = arriving.map((item) => {
      const { line } = item;
      const unitCost = text4(D(line.lineHt).div(D(line.quantity)));
      const lots = line.lotNumber
        ? [
            {
              number: line.lotNumber,
              manufacturedOn: dateOrNull(line.productionDate),
              expiresOn: dateOrNull(line.expiryDate),
              quantity: line.quantity.toFixed(4),
            },
          ]
        : [];
      return { ...moveOf(item), unitCost, lots };
    });
    await deps.inventory.receivePurchase(tx, v, { ...document, lines });
    for (const { purchaseLineId, unitCost } of lines) {
      await tx.purchaseDocumentLine.updateMany({
        where: { id: purchaseLineId },
        data: { landedUnitCost: unitCost },
      });
    }
  }

  // Received earlier: the invoice, or a price reduction, only corrects what the goods cost.
  const corrections = goods.flatMap((item) => {
    const { line, source, productId, warehouseId } = item;
    if (!source || isReceivedHere(row, line, uses)) return [];
    const quantity = D(line.quantity);
    const amount = isAvoir(row)
      ? D(line.lineHt).neg()
      : D(line.lineHt).minus(round4(source.lineHt.mul(quantity).div(source.quantity)));
    if (amount.isZero()) return [];
    return [{ productId, warehouseId, quantity: text4(quantity), amount: text4(amount) }];
  });
  if (corrections.length > 0) {
    await deps.inventory.revalue(tx, v, { ...document, reason: number, lines: corrections });
  }
}

/** `IMPORT_CHARGE` when a customs declaration proves the TVA instead of an invoice. */
export async function recordTva(
  deps: PurchasingDeps,
  tx: TenantTx,
  v: ValidationScope,
  row: Row,
  source: Extract<$Enums.TaxSource, 'PURCHASE_DOCUMENT' | 'IMPORT_CHARGE'> = 'PURCHASE_DOCUMENT',
) {
  const lost: { readonly reason: $Enums.NonDeductibleReason | null; readonly amount: Exact }[] = [];
  const sums = { deductible: ZERO, refused: ZERO, lost };
  const { rulesetId, supplierNumber } = row;
  const supplierDate = dateOrNull(row.supplierDate);
  if ((!isInvoice(row) && !isAvoir(row)) || !rulesetId || !supplierNumber || !supplierDate) {
    return sums;
  }
  const sign = isAvoir(row) ? -1 : 1;
  const { partner } = row;
  const decisions = await deps.fiscal.recordTax(
    tx,
    v,
    row.purchaseDocumentTaxes.map((tax) => ({
      kind: 'TVA_DEDUCTIBLE',
      source,
      sourceId: row.id,
      sourceLineKey: tax.tvaCode,
      rulesetId,
      tvaCode: tax.tvaCode,
      rate: tax.tvaRate.toFixed(4),
      baseHt: text4(D(tax.baseHt).mul(sign)),
      taxAmount: text4(D(tax.tvaAmount).mul(sign)),
      taxPointDate: supplierDate,
      document: { number: supplierNumber, date: supplierDate },
      partner: {
        id: partner.id,
        name: partner.legalName,
        nif: partner.nif,
        rc: partner.rc,
        ai: partner.ai,
        address: partner.address,
        dgiRegistrationNo: partner.dgiRegistrationNo,
      },
    })),
  );
  for (const tax of row.purchaseDocumentTaxes) {
    const decision = decisions.find((d) => d.sourceLineKey === tax.tvaCode);
    if (!decision) throw new Error('Every rate gets a decision');
    const counted = D(decision.deductibleAmount).abs();
    sums.deductible = sums.deductible.plus(counted);
    const { isDeductible, nonDeductibleReason } = decision;
    const refused = D(tax.tvaAmount).minus(counted);
    sums.refused = sums.refused.plus(refused);
    if (!refused.isZero()) lost.push({ reason: nonDeductibleReason, amount: refused });
    await tx.purchaseDocumentTax.updateMany({
      where: { id: tax.id },
      data: { isDeductible, nonDeductibleReason },
    });
  }
  return sums;
}

/** What is left of the orders, receipts or the invoice this document came from. */
async function updateSources(tx: TenantTx, v: ValidationScope, row: Row): Promise<void> {
  if (isAvoir(row)) {
    if (!row.correctsId) return;
    const invoice = await tx.purchaseDocument.findFirstOrThrow({ where: { id: row.correctsId } });
    const credited = D(invoice.creditedAmount).plus(D(row.netPayable));
    const avoirs = await tx.purchaseDocument.aggregate({
      where: { correctsId: invoice.id, status: 'VALIDATED' },
      _sum: { totalHt: true },
    });
    const isWhole = D(avoirs._sum.totalHt ?? '0').gte(D(invoice.totalHt));
    await tx.purchaseDocument.updateMany({
      where: { id: invoice.id },
      data: {
        creditedAmount: text4(credited),
        cancellationStatus: isWhole ? 'CANCELLED' : 'PARTIALLY_CREDITED',
      },
    });
    return;
  }
  const ids = row.purchaseDocumentLinksAsTarget.map((link) => link.sourceId);
  for (const source of await repo.findDocuments(tx, v.dossierId, ids)) {
    const uses = await repo.lineUse(
      tx,
      v,
      source.purchaseDocumentLines.map((line) => line.id),
    );
    const isDone = [...uses.values()].every((use) => use.used.gte(use.quantity));
    await tx.purchaseDocument.updateMany({
      where: { id: source.id },
      data: { fulfilmentStatus: isDone ? 'COMPLETE' : 'PARTIAL' },
    });
  }
}

export async function postDebt(
  deps: PurchasingDeps,
  tx: TenantTx,
  v: ValidationScope,
  row: Row,
  number: string,
): Promise<void> {
  const amount = D(row.netPayable);
  // Free samples: an invoice of zero owes nothing.
  if (amount.isZero()) return;
  const { ledger } = deps.partners;
  const account = { partnerId: row.partnerId, side: 'SUPPLIER' as const };
  const { entryId } = await ledger.post(tx, v, {
    ...account,
    kind: isAvoir(row) ? 'AVOIR' : 'FACTURE',
    amount: text4(isAvoir(row) ? amount.neg() : amount),
    date: v.fiscalDate,
    dueDate: isAvoir(row) ? null : dateOrNull(row.dueDate),
    reference: row.supplierNumber,
    label: number,
    purchaseDocumentId: row.id,
  });
  if (!isAvoir(row) || !row.correctsId) return;
  // The credit first reduces the invoice it is about. The rest stays available.
  const [debt] = await ledger.openItems(tx, v, { ...account, documentIds: [row.correctsId] });
  if (!debt || !D(debt.remaining).gt(0)) return;
  const used = D(debt.remaining).lt(amount) ? D(debt.remaining) : amount;
  await ledger.allocate(tx, v, {
    creditEntryId: entryId,
    date: v.fiscalDate,
    to: [{ debitEntryId: debt.entryId, amount: text4(used) }],
  });
}

export async function announce(
  tx: TenantTx,
  v: ValidationScope,
  row: Row,
  more: {
    deductible: Exact;
    refused: Exact;
    number: string;
    supplierName: string;
    /** SCF account of a charge line, by line number, when the caller knows it. */
    accountOf?: (lineNo: number) => string | null;
    /** TVA that is part of the cost of goods, with its account. */
    inCost?: { readonly accountCode: string | null; readonly amount: Exact };
  },
): Promise<void> {
  const [goods, others] = [
    row.purchaseDocumentLines.filter(isGoods),
    row.purchaseDocumentLines.filter((line) => !isGoods(line)),
  ];
  const documentType = isAvoir(row) ? 'AVOIR_FOURNISSEUR' : 'FACTURE_FOURNISSEUR';
  await publishDomainEvent(tx, {
    tenantId: v.tenantId,
    dossierId: v.dossierId,
    type: 'purchasing.document.validated.v1',
    aggregateType: 'purchase_document',
    aggregateId: row.id,
    payload: {
      date: v.fiscalDate,
      number: more.number,
      label: `${row.supplierNumber ?? more.number} ${more.supplierName}`,
      partnerId: row.partnerId,
      partnerName: more.supplierName,
      documentType: documentType satisfies $Enums.PurchaseDocumentType,
      supplierNumber: row.supplierNumber,
      dueDate: dateOrNull(row.dueDate),
      goodsHt: text4(goods.reduce((sum, line) => sum.plus(D(line.lineHt)), ZERO)),
      charges: [
        ...others.map((line) => ({
          accountCode: more.accountOf?.(line.lineNo) ?? null,
          ht: line.lineHt.toFixed(4),
        })),
        ...(more.inCost && !more.inCost.amount.isZero()
          ? [{ accountCode: more.inCost.accountCode, ht: text4(more.inCost.amount) }]
          : []),
      ],
      tvaDeductible: text4(more.deductible),
      tvaNonDeductible: text4(more.refused),
      tvaCapitalGoods: '0.0000',
      stampDuty: row.stampDuty.toFixed(4),
      packagingDeposit: row.packagingDepositTotal.toFixed(4),
      ttc: row.netPayable.toFixed(4),
    },
  });
}

/** Offered on the next order, and compared with the next invoice. */
async function rememberPrices(tx: TenantTx, v: ValidationScope, row: Row): Promise<void> {
  for (const line of row.purchaseDocumentLines) {
    if (!line.productId) continue;
    const key = { partnerId: row.partnerId, productId: line.productId };
    const facts = {
      packagingId: line.packagingId,
      lastPriceHt: netPrice(line),
      lastPurchasedOn: dateColumn(v.fiscalDate),
    };
    await tx.supplierProduct.createMany({
      data: [{ ...key, ...facts, tenantId: v.tenantId }],
      skipDuplicates: true,
    });
    await tx.supplierProduct.updateMany({ where: key, data: facts });
  }
}
