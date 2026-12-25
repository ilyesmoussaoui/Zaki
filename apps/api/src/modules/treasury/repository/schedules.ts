import type { api } from '@zaki/contracts';
import { toAmount } from '@zaki/fiscal-engine';
import { z } from 'zod';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import { decodeCursor, encodeCursor, type DossierContext } from '../../../platform/kernel/index.js';
import { daysLate } from '../domain/business-day.js';
import type { TreasuryDeps } from '../ports.js';
import { byDate, isoDate, money, moneyMode, page, toDbDate } from './convert.js';

export type ScheduleRow = Prisma.PaymentScheduleGetPayload<object>;

export async function presentSchedules(
  tx: TenantTx,
  ctx: DossierContext,
  deps: Pick<TreasuryDeps, 'partners' | 'purchases'>,
  rows: readonly ScheduleRow[],
): Promise<z.input<typeof api.paymentSchedule>[]> {
  const ids = [...new Set(rows.map((r) => r.partnerId))];
  const people = new Map((await deps.partners.summaries(tx, ids)).map((p) => [p.id, p]));
  const documentIds = [...new Set(rows.flatMap((r) => r.purchaseDocumentId ?? []))];
  const references = documentIds.length
    ? await deps.purchases.references(tx, documentIds)
    : new Map<string, string | null>();
  return rows.map((row) => {
    const partner = people.get(row.partnerId);
    if (!partner) throw new Error(`Instalment ${row.id} names an unknown supplier`);
    const dueDate = isoDate(row.dueDate);
    return {
      id: row.id,
      partner,
      purchaseDocumentId: row.purchaseDocumentId,
      documentReference: references.get(row.purchaseDocumentId ?? '') ?? null,
      dueDate,
      overdueDays: row.status === 'PLANNED' ? daysLate(dueDate, ctx.fiscalDate) : 0,
      amount: money(row.amount),
      mode: row.mode && moneyMode(row.mode),
      accountId: row.accountId,
      status: row.status,
      paymentId: row.paymentId,
      note: row.note,
      version: row.version,
    };
  });
}

const cursorKey = z.object({ d: z.iso.date(), id: z.uuid() });

export async function listSchedules(
  tx: TenantTx,
  ctx: DossierContext,
  deps: Pick<TreasuryDeps, 'partners' | 'purchases'>,
  f: z.output<typeof api.paymentSchedules.list.query>,
) {
  const after = f.cursor && decodeCursor(cursorKey, f.cursor);
  const found = f.q ? await deps.partners.search(tx, f.q, 200) : null;
  const where = {
    dossierId: ctx.dossierId,
    status: f.status,
    dueDate: byDate(f.from, f.to) ?? {},
    AND: [
      f.partnerId ? { partnerId: f.partnerId } : {},
      found ? { partnerId: { in: [...found] } } : {},
    ],
  } satisfies Prisma.PaymentScheduleWhereInput;
  const rows = await tx.paymentSchedule.findMany({
    where: {
      ...where,
      ...(after
        ? {
            OR: [
              { dueDate: { gt: toDbDate(after.d) } },
              { dueDate: toDbDate(after.d), id: { gt: after.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
    take: f.limit + 1,
  });
  const total = async (extra: Prisma.PaymentScheduleWhereInput) => {
    const { _sum } = await tx.paymentSchedule.aggregate({
      where: { AND: [where, extra] },
      _sum: { amount: true },
    });
    return _sum.amount ? money(_sum.amount) : toAmount('0');
  };
  const { items, nextCursor } = page(rows, f.limit, (r) =>
    encodeCursor({ d: isoDate(r.dueDate), id: r.id }),
  );
  return {
    items: await presentSchedules(tx, ctx, deps, items),
    nextCursor,
    total: await total({}),
    overdue: await total({ status: 'PLANNED', dueDate: { lt: toDbDate(ctx.fiscalDate) } }),
  };
}
