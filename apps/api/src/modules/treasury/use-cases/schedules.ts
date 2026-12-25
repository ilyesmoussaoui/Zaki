import type { api } from '@zaki/contracts';
import { D, sum, toAmount, type Decimal } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type DossierContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { invalidField, invalidState, notFound } from '../failures.js';
import type { TreasuryDeps } from '../ports.js';
import { getAccount } from '../repository/accounts.js';
import { dec, money, moneyMode, newId, toDb, toDbDate } from '../repository/convert.js';
import { readPayment } from '../repository/payments.js';
import { presentSchedules, type ScheduleRow } from '../repository/schedules.js';
import { partnerFor } from './plan-payment.js';
import { settle } from './settle.js';

type Bodies = typeof api.paymentSchedules;

/** Plans may not add up to more than the invoice still owes. */
async function refuseOverPlanning(
  deps: TreasuryDeps,
  tx: TenantTx,
  ctx: DossierContext,
  plan: { readonly partnerId: string; readonly documentId: string; readonly exceptId?: string },
  added: Decimal,
): Promise<void> {
  const open = await invoiceOf(deps, tx, ctx, plan.partnerId, plan.documentId);
  const others = await tx.paymentSchedule.findMany({
    where: {
      dossierId: ctx.dossierId,
      purchaseDocumentId: plan.documentId,
      status: 'PLANNED',
      ...(plan.exceptId ? { id: { not: plan.exceptId } } : {}),
    },
    select: { amount: true },
  });
  const left = D(open.remaining).minus(sum(others.map((o) => dec(o.amount))));
  if (added.gt(left)) {
    throw new AppError('treasury.over_allocated', {
      params: { reference: open.reference, left: toAmount(left) },
    });
  }
}

async function invoiceOf(
  deps: TreasuryDeps,
  tx: TenantTx,
  ctx: DossierContext,
  partnerId: string,
  documentId: string,
) {
  const items = await deps.partners.ledger.openItems(tx, ctx, {
    partnerId,
    side: 'SUPPLIER',
    documentIds: [documentId],
  });
  const open = items.find((i) => D(i.remaining).gt(0));
  if (!open) throw invalidField('purchaseDocumentId', 'nothing_owed');
  return open;
}

const present = async (deps: TreasuryDeps, tx: TenantTx, ctx: DossierContext, row: ScheduleRow) => {
  const [view] = await presentSchedules(tx, ctx, deps.partners, [row]);
  if (!view) throw notFound();
  return view;
};

export async function createSchedules(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  body: z.output<Bodies['create']['body']>,
) {
  const ctx = inDossier(request);
  // Two people planning the same invoice take turns.
  await deps.auditIsca.begin(tx, ctx);
  const partner = await partnerFor(deps, tx, body.partnerId, 'SUPPLIER');
  if (body.purchaseDocumentId) {
    const plan = { partnerId: partner.id, documentId: body.purchaseDocumentId };
    const total = sum(body.instalments.map((i) => i.amount));
    await refuseOverPlanning(deps, tx, ctx, plan, total);
  }
  const rows: ScheduleRow[] = [];
  for (const i of body.instalments) {
    if (i.accountId) await getAccount(tx, ctx, i.accountId);
    rows.push(
      await tx.paymentSchedule.create({
        data: {
          tenantId: ctx.tenantId,
          dossierId: ctx.dossierId,
          id: await newId(tx),
          partnerId: partner.id,
          purchaseDocumentId: body.purchaseDocumentId ?? null,
          dueDate: toDbDate(i.dueDate),
          amount: toDb(D(i.amount)),
          mode: i.mode ?? null,
          accountId: i.accountId ?? null,
          note: i.note ?? null,
        },
      }),
    );
  }
  return { items: await presentSchedules(tx, ctx, deps.partners, rows) };
}

async function planned(tx: TenantTx, ctx: DossierContext, id: string, version: number) {
  const row = await tx.paymentSchedule.findFirst({ where: { id, dossierId: ctx.dossierId } });
  if (!row) throw notFound();
  if (row.version !== version) throw new AppError('resource.version_conflict');
  if (row.status !== 'PLANNED') throw invalidState(row.status);
  return row;
}

async function change(
  tx: TenantTx,
  row: ScheduleRow,
  data: Prisma.PaymentScheduleUncheckedUpdateManyInput,
): Promise<ScheduleRow> {
  const { count } = await tx.paymentSchedule.updateMany({
    where: { id: row.id, version: row.version },
    data: { ...data, version: { increment: 1 } },
  });
  if (count !== 1) throw new AppError('resource.version_conflict');
  return tx.paymentSchedule.findFirstOrThrow({ where: { id: row.id } });
}

export async function updateSchedule(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  id: string,
  { version, ...body }: z.output<Bodies['update']['body']>,
) {
  const ctx = inDossier(request);
  await deps.auditIsca.begin(tx, ctx);
  const before = await planned(tx, ctx, id, version);
  if (body.accountId) await getAccount(tx, ctx, body.accountId);
  if (body.amount && before.purchaseDocumentId) {
    const plan = { partnerId: before.partnerId, documentId: before.purchaseDocumentId };
    await refuseOverPlanning(deps, tx, ctx, { ...plan, exceptId: id }, D(body.amount));
  }
  const row = await change(tx, before, {
    ...(body.dueDate ? { dueDate: toDbDate(body.dueDate) } : {}),
    ...(body.amount ? { amount: toDb(D(body.amount)) } : {}),
    ...(body.mode === undefined ? {} : { mode: body.mode }),
    ...(body.accountId === undefined ? {} : { accountId: body.accountId }),
    ...(body.note === undefined ? {} : { note: body.note }),
  });
  return present(deps, tx, ctx, row);
}

export async function cancelSchedule(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  id: string,
  version: number,
) {
  const ctx = inDossier(request);
  const before = await planned(tx, ctx, id, version);
  return present(deps, tx, ctx, await change(tx, before, { status: 'CANCELLED' }));
}

export async function paySchedule(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  id: string,
  body: z.output<Bodies['pay']['body']>,
) {
  const ctx = inDossier(request);
  const v = await deps.auditIsca.begin(tx, ctx);
  const { version, cashLimitReason, ...part } = body;
  const row = await planned(tx, ctx, id, version);
  const amount = money(row.amount);
  const invoice =
    row.purchaseDocumentId &&
    (await invoiceOf(deps, tx, v, row.partnerId, row.purchaseDocumentId));
  const accountId = part.accountId ?? row.accountId ?? undefined;
  const { payments } = await settle(deps, tx, v, {
    side: 'SUPPLIER',
    partnerId: row.partnerId,
    parts: [{ ...part, mode: moneyMode(part.mode), amount, accountId }],
    allocate: invoice ? [{ entryId: invoice.entryId, amount }] : 'OLDEST_FIRST',
    cashLimitReason,
    instalmentId: id,
  });
  const [paid] = payments;
  if (!paid) throw new Error('A payment has at least one part');
  let after = await tx.paymentSchedule.findFirstOrThrow({ where: { id } });
  if (after.status === 'PLANNED') {
    after = await change(tx, after, { status: 'PAID', paymentId: paid.payment.id });
  }
  return {
    schedule: await present(deps, tx, ctx, after),
    payment: await readPayment(tx, ctx, deps.partners, paid.payment.id),
  };
}
