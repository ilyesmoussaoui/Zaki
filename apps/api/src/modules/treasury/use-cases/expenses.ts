import type { api } from '@zaki/contracts';
import { checkSupplierCash, D, roundMoney, ruleset as legal, toAmount } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type DossierContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { fiscalInput, invalidField, notFound, onConstraint } from '../failures.js';
import type { TreasuryDeps } from '../ports.js';
import { newId, toDb, toDbDate } from '../repository/convert.js';
import { presentCategory, readExpense } from '../repository/expenses.js';
import { createPayment, taxPartner } from './create-payment.js';
import { accountOf, partnerFor, requireReference } from './plan-payment.js';

type NewExpense = z.output<typeof api.expenses.create.body>;

/** Suppliers round line by line, so the TVA on a receipt can differ slightly from ours. */
const ROUNDING_TOLERANCE = '1';

export async function createExpense(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  body: NewExpense,
) {
  const ctx = inDossier(request);
  const v = await deps.auditIsca.begin(tx, ctx);
  const { mode, tva, reference = null } = body;
  const category = await tx.expenseCategory.findFirst({
    where: { id: body.categoryId, archivedAt: null },
  });
  if (!category) throw invalidField('categoryId', 'unknown');
  if (body.receiptFileId && !(await deps.files.isFrom(tx, request, body.receiptFileId))) {
    throw invalidField('receiptFileId', 'unknown');
  }
  const partner = body.partnerId ? await partnerFor(deps, tx, body.partnerId, 'SUPPLIER') : null;
  const ruleset = await deps.fiscalDz.rulesetOn(tx, v.fiscalDate);
  requireReference(ruleset, mode, reference, 'reference');
  const account = await accountOf(tx, v, 'OUT', {
    mode,
    accountId: body.accountId,
    instrument: null,
  });

  const ht = D(body.amountHt);
  const tvaAmount = D(tva?.amount ?? '0');
  const ttc = ht.plus(tvaAmount);
  const rate = tva && fiscalInput('tva.code', () => legal.tvaRate(ruleset, tva.code).rate);
  if (rate !== undefined) {
    const expected = roundMoney(ht.times(rate).div('100'));
    if (tvaAmount.minus(expected).abs().gt(ROUNDING_TOLERANCE)) {
      throw invalidField('tva.amount', 'does_not_match_rate');
    }
  }
  // Art. 30 CTCA: paid in cash above the limit, the TVA cannot be deducted.
  const { overLimit } = checkSupplierCash(ruleset, { ttc, tva: tvaAmount, modes: [mode] });
  const claims = tva?.deductible === true && tvaAmount.gt(0);
  if (claims && !partner) throw invalidField('partnerId', 'required_to_deduct');
  if (claims && !tva.invoiceNumber) throw invalidField('tva.invoiceNumber', 'required_to_deduct');
  const deducts = claims && !overLimit;

  const id = await newId(tx);
  await onConstraint(
    tx.expense.create({
      data: {
        tenantId: v.tenantId,
        dossierId: v.dossierId,
        id,
        categoryId: category.id,
        partnerId: partner?.id ?? null,
        expenseDate: toDbDate(v.fiscalDate),
        label: body.label,
        amountHt: toDb(ht),
        tvaCode: tva?.code ?? null,
        tvaAmount: toDb(tvaAmount),
        isTvaDeductible: deducts,
        amountTtc: toDb(ttc),
        receiptFileId: body.receiptFileId ?? null,
        status: 'VALIDATED',
        createdById: v.userId,
        validatedAt: v.now,
      },
    }),
    { reference: invalidField('receiptFileId', 'unknown') },
  );
  const { payment } = await createPayment(deps, tx, v, {
    kind: 'EXPENSE',
    partner,
    account,
    mode,
    amount: ttc,
    stamp: null,
    reference,
    expenseId: id,
    expense: {
      accountCode: category.glAccountCode,
      ht: toAmount(ht),
      tvaDeductible: toAmount(deducts ? tvaAmount : '0'),
      tvaNonDeductible: toAmount(deducts ? '0' : tvaAmount),
    },
    ruleset,
    notes: tva?.invoiceNumber ? `Facture n° ${tva.invoiceNumber}` : null,
    label: body.label,
    shares: [],
  });
  if (claims && rate !== undefined) {
    await deps.fiscalDz.recordTax(tx, v, [
      {
        kind: 'TVA_DEDUCTIBLE',
        source: 'EXPENSE',
        sourceId: id,
        sourceLineKey: tva.code,
        rulesetId: ruleset.id,
        tvaCode: tva.code,
        rate: toAmount(rate),
        baseHt: toAmount(ht),
        taxAmount: toAmount(tvaAmount),
        taxPointDate: tva.invoiceDate ?? v.fiscalDate,
        ...(overLimit ? { deductible: { ok: false, reason: 'CASH_OVER_LIMIT' } } : {}),
        document: {
          number: tva.invoiceNumber ?? payment.number ?? '',
          date: tva.invoiceDate ?? v.fiscalDate,
        },
        partner: partner && taxPartner(partner),
      },
    ]);
  }
  return readExpense(tx, ctx, deps.partners, id);
}

/** For everybody who may see the expense, whoever added the file. */
export async function readReceipt(
  deps: Pick<TreasuryDeps, 'files'>,
  tx: TenantTx,
  ctx: DossierContext,
  id: string,
) {
  const row = await tx.expense.findFirst({
    where: { id, dossierId: ctx.dossierId, status: 'VALIDATED' },
    select: { receiptFileId: true },
  });
  if (!row?.receiptFileId) throw notFound();
  return deps.files.read(tx, ctx.tenantId, row.receiptFileId);
}

type Category = z.output<typeof api.expenseCategories.create.body>;
const taken = {
  duplicate: new AppError('resource.already_exists'),
  reference: invalidField('parentId', 'unknown'),
};

export async function createCategory(tx: TenantTx, request: TenantContext, body: Category) {
  const row = await onConstraint(
    tx.expenseCategory.create({
      data: {
        tenantId: request.tenantId,
        code: body.code,
        nameFr: body.nameFr,
        nameAr: body.nameAr ?? null,
        parentId: body.parentId ?? null,
        glAccountCode: body.glAccountCode ?? null,
      },
    }),
    taken,
  );
  await recordAudit(tx, request, {
    action: 'treasury.expense_category.created',
    entityType: 'expense_category',
    entityId: row.id,
    after: { code: row.code, nameFr: row.nameFr, glAccountCode: row.glAccountCode },
  });
  return presentCategory(row);
}

export async function updateCategory(
  tx: TenantTx,
  request: TenantContext,
  id: string,
  body: z.output<typeof api.expenseCategories.update.body>,
) {
  const before = await tx.expenseCategory.findFirst({ where: { id } });
  if (!before) throw notFound();
  const row = await tx.expenseCategory.update({
    where: { tenantId_id: { tenantId: request.tenantId, id } },
    data: {
      ...(body.nameFr === undefined ? {} : { nameFr: body.nameFr }),
      ...(body.nameAr === undefined ? {} : { nameAr: body.nameAr }),
      ...(body.glAccountCode === undefined ? {} : { glAccountCode: body.glAccountCode }),
      ...(body.archived === undefined
        ? {}
        : { archivedAt: body.archived ? (before.archivedAt ?? request.now) : null }),
    },
  });
  await recordAudit(tx, request, {
    action: 'treasury.expense_category.updated',
    entityType: 'expense_category',
    entityId: id,
    before: { nameFr: before.nameFr, glAccountCode: before.glAccountCode },
    after: { nameFr: row.nameFr, glAccountCode: row.glAccountCode, archived: !!row.archivedAt },
  });
  return presentCategory(row);
}
