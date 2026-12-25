import type { api } from '@zaki/contracts';
import { sum, toAmount } from '@zaki/fiscal-engine';
import { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import { decodeCursor, encodeCursor, type DossierContext } from '../../../platform/kernel/index.js';
import { userNames } from '../../auth-rbac/index.js';
import type { Partners } from '../../partners/index.js';
import { firstOfMonth } from '../domain/business-day.js';
import { nextStatuses } from '../domain/instrument.js';
import { notFound } from '../failures.js';
import type { InstrumentRow } from '../use-cases/record-movement.js';
import { byDate, dec, isoDate, money, page, toDbDate } from './convert.js';

type CheckView = z.input<typeof api.check>;
type Company = Pick<DossierContext, 'tenantId' | 'dossierId'>;

export async function presentChecks(
  tx: TenantTx,
  ctx: Company,
  partners: Partners,
  rows: readonly InstrumentRow[],
): Promise<CheckView[]> {
  const ids = [...new Set(rows.flatMap((r) => [r.partnerId, r.endorsedToId ?? []].flat()))];
  const people = new Map((await partners.summaries(tx, ids)).map((p) => [p.id, p]));
  const paymentIds = rows.flatMap((r) => r.paymentId ?? []);
  const entries = paymentIds.length
    ? await partners.ledger.paymentEntries(tx, ctx, { paymentIds })
    : [];
  return rows.map((row) => {
    const partner = people.get(row.partnerId);
    if (!partner) throw new Error(`Check ${row.id} names an unknown partner`);
    const settled = new Map(
      entries
        .filter((e) => e.paymentId === row.paymentId)
        .flatMap((e) => e.matches)
        .map((m) => [
          m.counterpartEntryId,
          { documentId: m.salesDocumentId ?? m.purchaseDocumentId, reference: m.reference },
        ]),
    );
    return {
      id: row.id,
      kind: row.kind,
      direction: row.direction,
      status: row.status,
      number: row.number,
      bankName: row.bankName,
      drawerName: row.drawerName,
      partner,
      amount: money(row.amount),
      issuedOn: isoDate(row.issuedOn),
      dueDate: isoDate(row.dueDate),
      depositAccountId: row.depositAccountId,
      depositSlipNo: row.depositSlipNo,
      endorsedTo: people.get(row.endorsedToId ?? '') ?? null,
      bouncedCount: row.bouncedCount,
      paymentId: row.paymentId,
      settles: [...settled.values()],
      nextStatuses: [...nextStatuses(row.direction, row.status)],
      version: row.version,
    };
  });
}

export async function readCheck(
  tx: TenantTx,
  ctx: Company,
  partners: Partners,
  id: string,
): Promise<z.input<typeof api.checkDetail>> {
  const row = await tx.paymentInstrument.findFirst({
    where: { id, dossierId: ctx.dossierId },
    include: { instrumentEvents: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] } },
  });
  if (!row) throw notFound();
  const [view] = await presentChecks(tx, ctx, partners, [row]);
  if (!view) throw notFound();
  const users = await userNames(
    tx,
    row.instrumentEvents.map((e) => e.userId),
  );
  return {
    ...view,
    drawerRib: row.drawerRib,
    scanFileId: row.scanFileId,
    events: row.instrumentEvents.map((e) => ({
      id: e.id,
      from: e.fromStatus,
      to: e.toStatus,
      date: isoDate(e.eventDate),
      at: e.createdAt.toISOString(),
      reason: e.reason,
      bankFee: e.bankFee && money(e.bankFee),
      by: users.get(e.userId ?? '') ?? null,
    })),
  };
}

const cursorKey = z.object({ d: z.iso.date(), id: z.uuid() });

export async function listChecks(
  tx: TenantTx,
  ctx: DossierContext,
  partners: Partners,
  f: z.output<typeof api.checks.list.query>,
) {
  const after = f.cursor && decodeCursor(cursorKey, f.cursor);
  const found = f.q ? await partners.search(tx, f.q, 100) : [];
  const rows = await tx.paymentInstrument.findMany({
    where: {
      dossierId: ctx.dossierId,
      direction: f.direction,
      ...(f.status ? { status: f.status } : {}),
      ...(f.partnerId ? { partnerId: f.partnerId } : {}),
      dueDate: byDate(f.dueFrom, f.dueTo) ?? {},
      AND: [
        f.q
          ? {
              OR: [
                { number: { contains: f.q, mode: 'insensitive' } },
                { bankName: { contains: f.q, mode: 'insensitive' } },
                { drawerName: { contains: f.q, mode: 'insensitive' } },
                { partnerId: { in: [...found] } },
              ],
            }
          : {},
        after
          ? {
              OR: [
                { dueDate: { gt: toDbDate(after.d) } },
                { dueDate: toDbDate(after.d), id: { gt: after.id } },
              ],
            }
          : {},
      ],
    },
    orderBy: [{ dueDate: 'asc' }, { id: 'asc' }],
    take: f.limit + 1,
  });
  const { items, nextCursor } = page(rows, f.limit, (r) =>
    encodeCursor({ d: isoDate(r.dueDate), id: r.id }),
  );
  return { items: await presentChecks(tx, ctx, partners, items), nextCursor };
}

const STATUSES = [
  'RECU',
  'REMIS_EN_BANQUE',
  'ENCAISSE',
  'IMPAYE',
  'RESTITUE',
  'ENDOSSE',
  'ANNULE',
] as const;

/** Cashed checks pile up for ever, so only those of the period are counted. */
export async function summariseChecks(
  tx: TenantTx,
  ctx: DossierContext,
  query: z.output<typeof api.checks.summary.query>,
) {
  const from = query.from ?? firstOfMonth(ctx.fiscalDate);
  const to = query.to ?? ctx.fiscalDate;
  const where = { dossierId: ctx.dossierId, direction: query.direction };
  const groups = await tx.paymentInstrument.groupBy({
    by: ['status'],
    where: { ...where, status: { not: 'ENCAISSE' } },
    _count: true,
    _sum: { amount: true },
  });
  const cashed = await tx.paymentInstrument.findMany({
    where: {
      ...where,
      status: 'ENCAISSE',
      instrumentEvents: { some: { toStatus: 'ENCAISSE', eventDate: byDate(from, to) ?? {} } },
    },
    select: { amount: true },
  });
  return {
    from,
    to,
    items: STATUSES.map((status) => {
      if (status === 'ENCAISSE') {
        const amount = toAmount(sum(cashed.map((c) => dec(c.amount))));
        return { status, count: cashed.length, amount };
      }
      const group = groups.find((g) => g.status === status);
      const amount = group?._sum.amount ? money(group._sum.amount) : toAmount('0');
      return { status, count: group?._count ?? 0, amount };
    }),
  };
}
