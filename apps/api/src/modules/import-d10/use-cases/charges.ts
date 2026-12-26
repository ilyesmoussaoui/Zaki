import type { api } from '@zaki/contracts';
import type { LegalRuleset } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type DossierContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import {
  D,
  dateColumn,
  dateOrNull,
  invalidField,
  notFound,
  onConstraint,
  round2,
  text4,
} from '../../catalog-colisage/index.js';
import { customsTaxes, invoiceTaxes, type TypedTax } from '../domain/charge-taxes.js';
import { inDinars } from '../domain/landed-cost.js';
import type { ImportDeps } from '../ports.js';
import * as repo from '../repository.js';
import { change, IN_WORK } from './files.js';
import { checkRate } from './invoices.js';

type Input = Omit<z.output<typeof api.importFiles.addCharges.body>, 'version'>;
interface Part {
  readonly id: string;
  readonly partId: string;
}

/**
 * SCF accounts told to accounting. Purchases still to be put in stock wait in 380 until the
 * reception moves them. The advance on income tax is a claim on the State.
 */
const COST_ACCOUNT = '380';
const INCOME_TAX_ACCOUNT = '444';
const accountOf = (charge: Pick<repo.ChargeRow, 'kind' | 'isCapitalised'>): string | null => {
  if (charge.kind === 'INCOME_TAX_ADVANCE') return INCOME_TAX_ACCOUNT;
  return charge.isCapitalised ? COST_ACCOUNT : null;
};

const exemptCode = (rules: LegalRuleset): string => {
  const [code] = rules.tvaRates
    .filter((rate) => rate.isExempt)
    .map((rate) => rate.code)
    .toSorted();
  if (code === undefined) throw new AppError('fiscal.ruleset_missing');
  return code;
};

async function prepared(
  deps: ImportDeps,
  tx: TenantTx,
  at: DossierContext,
  file: repo.FileRow,
  input: Input,
) {
  const isCustoms = input.kind === 'CUSTOMS';
  if (isCustoms && input.currencyCode !== 'DZD') {
    throw invalidField('currencyCode', 'customs_in_dinars');
  }
  const rate = D(input.exchangeRate);
  checkRate(input.currencyCode, rate);
  if (input.partnerId && !(await repo.isOwnSupplier(tx, input.partnerId))) {
    throw invalidField('partnerId', 'unknown');
  }
  // The declaration is the file's own: its number is typed once, on whichever screen comes first.
  const number = input.number?.trim() || (isCustoms ? file.d10Number : null) || null;
  const documentDate = input.documentDate ?? (isCustoms ? dateOrNull(file.d10Date) : null);
  if (documentDate && documentDate > at.fiscalDate) {
    throw invalidField('documentDate', 'in_the_future');
  }
  if (input.dueDate && documentDate && input.dueDate < documentDate) {
    throw invalidField('dueDate', 'before_document');
  }

  const rules = await deps.fiscal.rulesetOn(tx, documentDate ?? at.fiscalDate);
  const exempt = exemptCode(rules);
  const foreign = input.charges.map((charge) => round2(D(charge.amount)));
  const dinars = inDinars(foreign, rate);
  const charges = input.charges.map((charge, index) => {
    const amount = dinars[index];
    if (!amount?.gt(0)) throw invalidField(`charges.${index}.amount`, 'not_positive');
    return {
      amount,
      row: {
        lineNo: index + 1,
        kind: charge.kind,
        label: charge.label,
        amountForeign: text4(foreign[index] ?? amount),
        amountDzd: text4(amount),
        tvaCode: isCustoms ? exempt : (charge.tvaCode ?? exempt),
        // Imputed on the income tax of the company: never paid for the goods.
        isCapitalised: charge.kind !== 'INCOME_TAX_ADVANCE' && charge.isCapitalised,
        allocationKey: charge.allocationKey,
      },
    };
  });
  const taxes = isCustoms
    ? customsTaxes(rules, input.taxes ?? [])
    : invoiceTaxes(
        rules,
        charges.map(({ amount, row }) => ({ tvaCode: row.tvaCode, amount })),
        input.taxes,
      );
  return {
    header: {
      kind: input.kind,
      partnerId: input.partnerId ?? null,
      number,
      documentDate: documentDate ? dateColumn(documentDate) : null,
      dueDate: input.dueDate ? dateColumn(input.dueDate) : null,
      currencyCode: input.currencyCode,
      exchangeRate: input.exchangeRate,
    },
    charges: charges.map((charge) => charge.row),
    taxes,
  };
}
const badCurrency = { reference: () => invalidField('currencyCode', 'unknown') };

async function writeParts(
  tx: TenantTx,
  at: DossierContext,
  documentId: string,
  { charges, taxes }: Pick<Awaited<ReturnType<typeof prepared>>, 'charges' | 'taxes'>,
): Promise<void> {
  const own = {
    tenantId: at.tenantId,
    dossierId: at.dossierId,
    documentId,
    createdAt: at.now,
  };
  await tx.importCharge.createMany({ data: charges.map((charge) => ({ ...own, ...charge })) });
  await tx.importChargeTax.createMany({ data: taxes.map((tax) => ({ ...own, ...tax })) });
}

export async function addCharges(
  deps: ImportDeps,
  id: string,
  { version, ...input }: z.output<typeof api.importFiles.addCharges.body>,
  ctx: TenantContext,
  tx: TenantTx,
) {
  const at = inDossier(ctx);
  return change(deps, tx, at, { id, version, while: IN_WORK }, async (file) => {
    const { header, ...parts } = await prepared(deps, tx, at, file, input);
    const document = await onConstraint(
      tx.importChargeDocument.create({
        data: {
          ...header,
          tenantId: at.tenantId,
          dossierId: at.dossierId,
          importFileId: id,
          createdAt: at.now,
        },
        select: { id: true },
      }),
      badCurrency,
    );
    await writeParts(tx, at, document.id, parts);
  });
}

function known(
  file: repo.FileRow,
  documentId: string,
  status: repo.ChargeDocumentRow['status'],
): repo.ChargeDocumentRow {
  const document = file.importChargeDocuments.find((row) => row.id === documentId);
  if (!document) throw notFound();
  if (document.status !== status) {
    throw new AppError('resource.invalid_state', { params: { state: document.status } });
  }
  return document;
}

export const updateCharges = (
  deps: ImportDeps,
  { id, partId }: Part,
  { version, ...input }: z.output<typeof api.importFiles.updateCharges.body>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const at = inDossier(ctx);
    return change(deps, tx, at, { id, version, while: IN_WORK }, async (file) => {
      known(file, partId, 'ESTIMATE');
      const { header, ...parts } = await prepared(deps, tx, at, file, input);
      await onConstraint(
        tx.importChargeDocument.updateMany({ where: { id: partId }, data: header }),
        badCurrency,
      );
      await tx.importCharge.deleteMany({ where: { documentId: partId } });
      await tx.importChargeTax.deleteMany({ where: { documentId: partId } });
      await writeParts(tx, at, partId, parts);
    });
  });

export const removeCharges = (
  deps: ImportDeps,
  { id, partId }: Part,
  { version }: { version: number },
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, (tx) =>
    change(deps, tx, inDossier(ctx), { id, version, while: IN_WORK }, async (file) => {
      known(file, partId, 'ESTIMATE');
      await tx.importChargeDocument.deleteMany({ where: { id: partId } });
    }),
  );

const proofOf = (document: repo.ChargeDocumentRow) =>
  document.kind === 'CUSTOMS' ? ('CUSTOMS' as const) : ('INVOICE' as const);

/** Its own code, so it is found again whatever the company renames it to. */
const CUSTOMS_CODE = 'DOUANES';
/**
 * Customs are the same creditor for every file, so nobody has to choose them: the first receipt
 * adds them to the suppliers.
 */
async function customsOffice(deps: ImportDeps, tx: TenantTx, at: DossierContext): Promise<string> {
  const known = await tx.partner.findFirst({ where: { code: CUSTOMS_CODE } });
  if (!known) {
    const { id } = await deps.partners.directory.create(tx, at, 'SUPPLIER', {
      code: CUSTOMS_CODE,
      legalName: 'Douanes algériennes',
      legalNameAr: 'الجمارك الجزائرية',
    });
    return id;
  }
  if (known.archivedAt) {
    await tx.partner.updateMany({ where: { id: known.id }, data: { archivedAt: null } });
  }
  await deps.partners.directory.addRole(tx, known.id, 'SUPPLIER');
  return known.id;
}

/** The paper is here: it becomes a debt, its TVA is declared, and nobody may change it any more. */
export async function postCharges(
  deps: ImportDeps,
  { id, partId }: Part,
  { version }: { version: number },
  ctx: TenantContext,
  tx: TenantTx,
) {
  const v = await deps.audit.begin(tx, inDossier(ctx));
  return change(deps, tx, v, { id, version, while: IN_WORK }, async (file) => {
    const document = known(file, partId, 'ESTIMATE');
    const { number } = document;
    const partnerId =
      document.partnerId ?? (document.kind === 'CUSTOMS' ? await customsOffice(deps, tx, v) : null);
    const documentDate = dateOrNull(document.documentDate);
    if (!partnerId || !number || !documentDate) {
      const missing = [
        ...(partnerId ? [] : ['partner']),
        ...(number ? [] : ['number']),
        ...(documentDate ? [] : ['documentDate']),
      ];
      throw new AppError('imports.reference_missing', { params: { missing: missing.join(',') } });
    }
    const charges = document.importCharges.map((charge) => ({
      description: charge.label,
      amount: charge.amountDzd.toFixed(4),
      tvaCode: charge.tvaCode ?? '',
    }));
    const taxes: TypedTax[] = document.importChargeTaxes.map((tax) => ({
      tvaCode: tax.tvaCode,
      baseHt: tax.baseHt.toFixed(4),
      tvaAmount: tax.tvaAmount.toFixed(4),
    }));
    // An estimate may have waited while the legal rates changed.
    const rules = await deps.fiscal.rulesetOn(tx, documentDate);
    if (document.kind === 'CUSTOMS') customsTaxes(rules, taxes);
    else {
      const lines = charges.map((charge) => ({ ...charge, amount: D(charge.amount) }));
      invoiceTaxes(rules, lines, taxes);
    }
    const posted = await deps.purchases.recordImportCharges(tx, v, {
      importFileId: id,
      supplierId: partnerId,
      supplierNumber: number,
      supplierDate: documentDate,
      dueDate: dateOrNull(document.dueDate),
      charges,
      taxes,
      proof: proofOf(document),
      accountCodes: document.importCharges.map(accountOf),
      costAccountCode: COST_ACCOUNT,
    });
    await tx.importChargeDocument.updateMany({
      where: { id: partId },
      data: { status: 'POSTED', partnerId, purchaseDocumentId: posted.id },
    });
    if (D(posted.tvaInCost).gt(0)) {
      await tx.importCharge.create({
        data: {
          tenantId: v.tenantId,
          dossierId: v.dossierId,
          documentId: partId,
          lineNo: charges.length + 1,
          kind: 'TVA_NOT_RECOVERED',
          label: taxes.map((tax) => tax.tvaCode).join(', '),
          amountForeign: posted.tvaInCost,
          amountDzd: posted.tvaInCost,
          createdAt: v.now,
        },
      });
    }
    await recordAudit(tx, ctx, {
      action: 'imports.charges.posted',
      entityType: 'import_file',
      entityId: id,
      after: { document: number, number: posted.number },
    });
  });
}

/** A paper posted wrongly is undone by a full avoir, then entered again. */
export async function cancelCharges(
  deps: ImportDeps,
  { id, partId }: Part,
  { version, reason }: { version: number; reason: string },
  ctx: TenantContext,
  tx: TenantTx,
) {
  const v = await deps.audit.begin(tx, inDossier(ctx));
  return change(deps, tx, v, { id, version, while: IN_WORK }, async (file) => {
    const document = known(file, partId, 'POSTED');
    if (!document.purchaseDocumentId) throw new Error('A posted paper has its registration');
    const avoir = await deps.purchases.cancelImportCharges(tx, v, {
      purchaseDocumentId: document.purchaseDocumentId,
      reason,
      proof: proofOf(document),
      accountCodes: document.importCharges
        .filter((charge) => charge.kind !== 'TVA_NOT_RECOVERED')
        .map(accountOf),
      costAccountCode: COST_ACCOUNT,
    });
    await tx.importChargeDocument.updateMany({
      where: { id: partId },
      data: { status: 'CANCELLED', creditDocumentId: avoir.id },
    });
    await recordAudit(tx, ctx, {
      action: 'imports.charges.cancelled',
      entityType: 'import_file',
      entityId: id,
      reason,
      after: { document: document.number, number: avoir.number },
    });
  });
}
