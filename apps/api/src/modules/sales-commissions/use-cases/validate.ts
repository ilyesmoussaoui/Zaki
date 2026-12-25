import type { api } from '@zaki/contracts';
import { D, toAmount, ZERO } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type DossierContext,
  type TenantContext,
  type ValidationScope,
} from '../../../platform/kernel/index.js';
import { firstDay, lastDay, monthOf, type Month } from '../domain/month.js';
import { totalOf } from '../domain/statement.js';
import { invalidField, notFound } from '../failures.js';
import type { CommissionSource } from '../contract.js';
import type { CommissionDeps } from '../ports.js';
import { isoDate, toDb, toDbDate } from '../repository/convert.js';
import { findStatements, insertAccruals, type StatementRow } from '../repository/statements.js';
import {
  isPaid,
  openBreakdown,
  openTotals,
  paidOnPayslip,
  readMonth,
  statementTotal,
  validatedRow,
} from './months.js';

type Bodies = typeof api.commissions;

export async function validateMonth(
  deps: CommissionDeps,
  tx: TenantTx,
  request: TenantContext,
  month: Month,
  { items }: z.output<Bodies['validate']['body']>,
) {
  const ctx = inDossier(request);
  if (lastDay(month) >= ctx.fiscalDate) {
    throw new AppError('commissions.month_not_over', { params: { month } });
  }
  // No payment, avoir or bounced check of the company can move until this is written.
  const v = await deps.auditIsca.begin(tx, ctx);
  const book = await readMonth(deps, tx, ctx, month);
  const written: string[] = [];
  for (const [i, item] of items.entries()) {
    const same = (p: { readonly salesRepId: string; readonly planId: string }) =>
      p.salesRepId === item.salesRepId && p.planId === item.planId;
    if (book.validated.some(same) || items.slice(0, i).some(same)) {
      throw new AppError('resource.already_exists');
    }
    const found = book.open.find((o) => same({ salesRepId: o.rep.id, planId: o.plan.id }));
    if (!found) throw await notOpen(tx, ctx, item);
    if (found.blockedBy) {
      throw new AppError('commissions.earlier_month_open', { params: { month: found.blockedBy } });
    }
    const totals = openTotals(found);
    const total = totalOf(totals);
    if (!total.eq(item.expected)) {
      throw new AppError('commissions.total_changed', { params: { total: toAmount(total) } });
    }
    const correction = D(item.correction?.amount ?? '0');
    if (item.correction && correction.isZero()) {
      throw invalidField(`items.${i}.correction.amount`, 'zero');
    }
    const { id } = await tx.commissionStatement.create({
      data: {
        tenantId: v.tenantId,
        dossierId: v.dossierId,
        salesRepId: item.salesRepId,
        planId: item.planId,
        periodStart: toDbDate(firstDay(month)),
        periodEnd: toDbDate(lastDay(month)),
        collectedAmount: toDb(found.result.collected),
        collectedBase: toDb(found.result.base),
        commissionAmount: toDb(totals.commission),
        adjustmentAmount: toDb(totals.adjustment),
        carriedIn: toDb(totals.carriedIn),
        correctionAmount: toDb(correction),
        correctionReason: item.correction?.reason ?? null,
        target: found.target && toDb(found.target),
        breakdown: openBreakdown(found),
        status: 'VALIDATED',
        validatedAt: v.now,
        validatedById: v.userId,
      },
      select: { id: true },
    });
    const owner = { salesRepId: item.salesRepId, planId: item.planId, statementId: id };
    await insertAccruals(tx, v, owner, found.rows);
    await recordAudit(tx, request, {
      action: 'commissions.month.validated',
      entityType: 'commission_statement',
      entityId: id,
      after: {
        month,
        rep: found.rep.code,
        plan: found.plan.code,
        total: toAmount(total.plus(correction)),
        correction: toAmount(correction),
      },
      ...(item.correction ? { reason: item.correction.reason } : {}),
    });
    written.push(id);
  }
  const statements = await findStatements(tx, ctx, { id: { in: written } });
  return { items: statements.map((s) => validatedRow(s, new Set())) };
}

/** Why a rep is not in the list: overtaken by a later month, or never on this plan. */
async function notOpen(
  tx: TenantTx,
  ctx: DossierContext,
  { salesRepId, planId }: { readonly salesRepId: string; readonly planId: string },
): Promise<AppError> {
  const last = (await findStatements(tx, ctx, { salesRepId, planId })).at(-1);
  if (!last) return notFound();
  return new AppError('commissions.later_month_validated', {
    params: { month: monthOf(isoDate(last.periodStart)) },
  });
}

export async function payStatement(
  deps: CommissionDeps,
  tx: TenantTx,
  request: TenantContext,
  id: string,
  body: z.output<Bodies['pay']['body']>,
) {
  const ctx = inDossier(request);
  await deps.auditIsca.begin(tx, ctx);
  const [statement] = await findStatements(tx, ctx, { id });
  if (!statement) throw notFound();
  if (paidOnPayslip(ctx, statement.salesRep.employeeId)) {
    throw new AppError('commissions.paid_by_payroll');
  }
  const total = statementTotal(statement);
  if (await isSettled(deps, tx, ctx, statement)) {
    throw new AppError('resource.invalid_state', { params: { status: 'PAID' } });
  }
  if (total.lte(ZERO)) {
    throw new AppError('resource.invalid_state', { params: { status: 'NOTHING_DUE' } });
  }
  const month = monthOf(isoDate(statement.periodStart));
  const { paymentId } = await deps.collections.payExpense(tx, request, {
    categoryId: body.categoryId,
    accountId: body.accountId,
    mode: body.mode,
    label: `Commission ${month}, ${statement.salesRep.fullName}`,
    amountHt: toAmount(total),
    ...(body.reference ? { reference: body.reference } : {}),
  });
  await tx.commissionStatement.updateMany({
    where: { id, dossierId: ctx.dossierId },
    data: { paymentId, status: 'PAID', version: { increment: 1 } },
  });
  const [after] = await findStatements(tx, ctx, { id });
  if (!after) throw notFound();
  return validatedRow(after, new Set());
}

async function isSettled(
  deps: Pick<CommissionDeps, 'collections'>,
  tx: TenantTx,
  ctx: Pick<DossierContext, 'tenantId' | 'dossierId'>,
  s: StatementRow,
): Promise<boolean> {
  const undone = await deps.collections.reversedPayments(tx, ctx, s.paymentId ? [s.paymentId] : []);
  return isPaid(s, undone);
}

/** What payroll takes and gives back. See contract.ts. */
export const payrollSource = (deps: Pick<CommissionDeps, 'collections'>): CommissionSource => ({
  async due(tx, ctx, { month }) {
    if (!ctx.entitlements.modules.sales_commissions) return [];
    const statements = await findStatements(tx, ctx, {
      salesRep: { employeeId: { not: null } },
      periodStart: { lte: toDbDate(firstDay(month)) },
      payrollRunId: null,
    });
    const undone = await deps.collections.reversedPayments(
      tx,
      ctx,
      statements.flatMap((s) => s.paymentId ?? []),
    );
    return statements.flatMap((s) => {
      const { employeeId } = s.salesRep;
      const total = statementTotal(s);
      if (!employeeId || isPaid(s, undone) || total.lte(ZERO)) return [];
      return [
        {
          statementId: s.id,
          employeeId,
          month: monthOf(isoDate(s.periodStart)),
          amount: toAmount(total),
        },
      ];
    });
  },

  async markPaid(tx: TenantTx, v: ValidationScope, { runId, statementIds }) {
    const statements = await findStatements(tx, v, { id: { in: [...statementIds] } });
    if (statements.length !== new Set(statementIds).size) throw notFound();
    for (const s of statements) {
      if (await isSettled(deps, tx, v, s)) {
        throw new AppError('resource.invalid_state', { params: { status: 'PAID' } });
      }
    }
    await tx.commissionStatement.updateMany({
      where: { dossierId: v.dossierId, id: { in: [...statementIds] } },
      data: { payrollRunId: runId, paymentId: null, status: 'PAID', version: { increment: 1 } },
    });
  },
});
