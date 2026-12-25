import type { api } from '@zaki/contracts';
import { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import { decodeCursor, encodeCursor, type DossierContext } from '../../../platform/kernel/index.js';
import { userNames } from '../../auth-rbac/index.js';
import type { TransactionRow } from '../use-cases/record-movement.js';
import { byDate, isoDate, money, moneyMode, page, toDbDate } from './convert.js';

type Movement = z.input<typeof api.treasuryMovement>;
type Filter = z.output<typeof api.treasuryMovements.list.query>;

export async function presentMovements(
  tx: TenantTx,
  rows: readonly TransactionRow[],
): Promise<Movement[]> {
  const accounts = await tx.treasuryAccount.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.accountId))] } },
    select: { id: true, name: true },
  });
  const names = new Map(accounts.map((a) => [a.id, a.name]));
  const users = await userNames(
    tx,
    rows.map((r) => r.createdById),
  );
  return rows.map((r) => ({
    id: r.id,
    accountId: r.accountId,
    accountName: names.get(r.accountId) ?? '',
    kind: r.kind,
    direction: r.direction,
    mode: moneyMode(r.mode),
    amount: money(r.amount),
    stampDuty: money(r.stampDuty),
    balanceAfter: money(r.balanceAfter),
    date: isoDate(r.transactionDate),
    occurredAt: r.occurredAt.toISOString(),
    label: r.label,
    reference: r.reference,
    paymentId: r.paymentId,
    instrumentId: r.instrumentId,
    closingId: r.closingId,
    reversesId: r.reversesId,
    createdBy: users.get(r.createdById ?? '') ?? null,
    sequenceNo: String(r.sequenceNo ?? ''),
    recordHash: r.recordHash ?? '',
  }));
}

const cursorKey = z.object({ d: z.iso.date(), at: z.iso.datetime(), id: z.uuid() });

export async function listMovements(tx: TenantTx, ctx: DossierContext, f: Filter) {
  const after = f.cursor && decodeCursor(cursorKey, f.cursor);
  const rows = await tx.treasuryTransaction.findMany({
    where: {
      dossierId: ctx.dossierId,
      ...(f.accountId ? { accountId: f.accountId } : {}),
      ...(f.kind ? { kind: f.kind } : {}),
      ...(f.direction ? { direction: f.direction } : {}),
      transactionDate: byDate(f.from, f.to) ?? {},
      AND: [
        f.q
          ? {
              OR: [
                { label: { contains: f.q, mode: 'insensitive' } },
                { reference: { contains: f.q, mode: 'insensitive' } },
                { payment: { number: { contains: f.q, mode: 'insensitive' } } },
              ],
            }
          : {},
        after
          ? {
              OR: [
                { transactionDate: { lt: toDbDate(after.d) } },
                { transactionDate: toDbDate(after.d), occurredAt: { lt: new Date(after.at) } },
                {
                  transactionDate: toDbDate(after.d),
                  occurredAt: new Date(after.at),
                  id: { lt: after.id },
                },
              ],
            }
          : {},
      ],
    },
    orderBy: [{ transactionDate: 'desc' }, { occurredAt: 'desc' }, { id: 'desc' }],
    take: f.limit + 1,
  });
  const { items, nextCursor } = page(rows, f.limit, (r) =>
    encodeCursor({ d: isoDate(r.transactionDate), at: r.occurredAt.toISOString(), id: r.id }),
  );
  return { items: await presentMovements(tx, items), nextCursor };
}
