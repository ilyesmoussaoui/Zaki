import type { api } from '@zaki/contracts';
import { D, sum, toAmount } from '@zaki/fiscal-engine';
import { z } from 'zod';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import { decodeCursor, encodeCursor, type DossierContext } from '../../../platform/kernel/index.js';
import { userNames } from '../../auth-rbac/index.js';
import type { Partners } from '../../partners/index.js';
import { daysLate } from '../domain/business-day.js';
import { notFound } from '../failures.js';
import { byDate, dec, isoDate, money, moneyMode, page, toDbDate } from './convert.js';

type PaymentView = z.input<typeof api.payment>;
type RowView = z.input<typeof api.paymentRow>;
type Filter = z.output<typeof api.payments.list.query>;

const shown = {
  account: { select: { name: true } },
  treasuryTransactions: true,
} satisfies Prisma.PaymentInclude;
type Shown = Prisma.PaymentGetPayload<{ include: typeof shown }>;

const KINDS = [
  'CUSTOMER_RECEIPT',
  'CUSTOMER_REFUND',
  'SUPPLIER_PAYMENT',
  'SUPPLIER_REFUND',
  'EXPENSE',
] as const;

/** Movements that began with a payment row. A salary or a tax payment has its own screens. */
const listed = { some: { kind: { in: [...KINDS] } } };
const kindOf = (row: Shown) => {
  const first = row.treasuryTransactions.find((t) => t.kind !== 'REVERSAL');
  const kind = KINDS.find((k) => k === first?.kind);
  if (!first || !kind) throw new Error(`Payment ${row.id} has no movement`);
  return { kind, movement: first };
};

async function details(
  tx: TenantTx,
  ctx: Pick<DossierContext, 'tenantId' | 'dossierId'>,
  partners: Partners,
  rows: readonly Shown[],
) {
  const ids = rows.map((r) => r.id);
  const partnerIds = [...new Set(rows.flatMap((r) => r.partnerId ?? []))];
  const people = new Map((await partners.summaries(tx, partnerIds)).map((p) => [p.id, p]));
  const entries = ids.length
    ? await partners.ledger.paymentEntries(tx, ctx, { paymentIds: ids })
    : [];
  const base = (row: Shown): RowView => {
    const { kind } = kindOf(row);
    const left = entries.filter((e) => e.paymentId === row.id).map((e) => D(e.remaining));
    return {
      id: row.id,
      number: row.number ?? '',
      kind,
      direction: row.direction,
      partner: people.get(row.partnerId ?? '') ?? null,
      groupId: row.groupId,
      accountId: row.accountId,
      accountName: row.account.name,
      mode: moneyMode(row.mode),
      date: isoDate(row.paymentDate),
      amount: money(row.amount),
      stampDuty: money(row.stampDuty),
      stampCredit: money(row.stampCredit),
      total: toAmount(dec(row.amount).plus(dec(row.stampDuty)).plus(dec(row.stampCredit))),
      reference: row.reference,
      unallocated: toAmount(sum(left).abs()),
      reversed: row.treasuryTransactions.some((t) => t.kind === 'REVERSAL'),
    };
  };
  return { base, entries };
}

export async function presentPayments(
  tx: TenantTx,
  ctx: Pick<DossierContext, 'tenantId' | 'dossierId'>,
  partners: Partners,
  ids: readonly string[],
): Promise<PaymentView[]> {
  const rows = await tx.payment.findMany({
    where: { id: { in: [...ids] }, dossierId: ctx.dossierId, treasuryTransactions: listed },
    include: shown,
  });
  const { base, entries } = await details(tx, ctx, partners, rows);
  const users = await userNames(
    tx,
    rows.map((r) => r.validatedById),
  );
  const views = rows.map((row): PaymentView => {
    const { movement } = kindOf(row);
    return {
      ...base(row),
      stamp:
        row.direction === 'IN' && row.mode === 'CASH'
          ? {
              base: money(row.stampBase),
              tranches: row.stampTranches,
              rate: money(row.stampRate),
              dutyBeforeCap: money(row.stampDutyBeforeCap),
            }
          : null,
      allocations: entries
        .filter((e) => e.paymentId === row.id)
        .flatMap((e) => e.matches)
        .filter((m) => !m.released)
        .map((m) => ({
          entryId: m.counterpartEntryId,
          documentId: m.salesDocumentId ?? m.purchaseDocumentId,
          reference: m.reference,
          amount: m.amount,
          date: m.date,
        })),
      instrumentId: movement.instrumentId,
      expenseId: row.expenseId,
      refundOfId: row.refundOfId,
      cashLimitReason: row.cashThresholdReason,
      notes: row.notes,
      createdBy: users.get(row.validatedById ?? '') ?? null,
      validatedAt: (row.validatedAt ?? row.createdAt).toISOString(),
      sequenceNo: String(movement.sequenceNo ?? ''),
      recordHash: movement.recordHash ?? '',
    };
  });
  return ids.flatMap((id) => views.find((p) => p.id === id) ?? []);
}

export async function readPayment(
  tx: TenantTx,
  ctx: DossierContext,
  partners: Partners,
  id: string,
): Promise<PaymentView> {
  const [payment] = await presentPayments(tx, ctx, partners, [id]);
  if (!payment) throw notFound();
  return payment;
}

const cursorKey = z.object({ d: z.iso.date(), id: z.uuid() });

export async function listPayments(
  tx: TenantTx,
  ctx: DossierContext,
  partners: Partners,
  f: Filter,
) {
  const after = f.cursor && decodeCursor(cursorKey, f.cursor);
  const found = f.q ? await partners.search(tx, f.q, 100) : [];
  const rows = await tx.payment.findMany({
    where: {
      dossierId: ctx.dossierId,
      status: 'VALIDATED',
      treasuryTransactions: f.kind ? { some: { kind: f.kind } } : listed,
      ...(f.mode ? { mode: f.mode } : {}),
      ...(f.partnerId ? { partnerId: f.partnerId } : {}),
      ...(f.accountId ? { accountId: f.accountId } : {}),
      paymentDate: byDate(f.from, f.to) ?? {},
      AND: [
        f.q
          ? {
              OR: [
                { number: { contains: f.q, mode: 'insensitive' } },
                { reference: { contains: f.q, mode: 'insensitive' } },
                { partnerId: { in: [...found] } },
              ],
            }
          : {},
        after
          ? {
              OR: [
                { paymentDate: { lt: toDbDate(after.d) } },
                { paymentDate: toDbDate(after.d), id: { lt: after.id } },
              ],
            }
          : {},
      ],
    },
    include: shown,
    orderBy: [{ paymentDate: 'desc' }, { id: 'desc' }],
    take: f.limit + 1,
  });
  const { items, nextCursor } = page(rows, f.limit, (r) =>
    encodeCursor({ d: isoDate(r.paymentDate), id: r.id }),
  );
  const { base } = await details(tx, ctx, partners, items);
  return { items: items.map(base), nextCursor };
}

export async function readOpenItems(
  tx: TenantTx,
  ctx: DossierContext,
  partners: Partners,
  filter: z.output<typeof api.payments.openItems.query>,
) {
  await partners.identity(tx, filter.partnerId);
  const all = await partners.ledger.openItems(tx, ctx, filter);
  const debts = all.filter((i) => D(i.remaining).gt(0));
  const credits = all.filter((i) => D(i.remaining).lt(0));
  return {
    items: debts.map((i) => ({
      entryId: i.entryId,
      documentId: i.salesDocumentId ?? i.purchaseDocumentId,
      reference: i.reference,
      date: i.date,
      dueDate: i.dueDate,
      overdueDays: i.dueDate ? daysLate(i.dueDate, ctx.fiscalDate) : 0,
      total: i.amount,
      left: i.remaining,
    })),
    totalLeft: toAmount(sum(debts.map((i) => i.remaining))),
    unallocatedCredit: toAmount(sum(credits.map((i) => i.remaining)).abs()),
  };
}
