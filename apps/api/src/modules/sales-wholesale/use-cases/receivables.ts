import type { TenantTx } from '../../../platform/database/index.js';
import { decodeCursor, encodeCursor, type TenantContext } from '../../../platform/kernel/index.js';
import { z } from 'zod';
import {
  age,
  agingView,
  listEntries,
  readStatement,
  type Aging,
  type LedgerEntry,
} from '../../partners/index.js';
import { actorOf, invalidField, type Actor } from '../actor.js';
import { daysBetween } from '../domain/calendar.js';
import { exposureView } from '../domain/credit.js';
import { D, sum, text4, ZERO, type Money } from '../domain/money.js';
import { requireClient, termsOf } from '../repository/clients.js';

const debtOf = (partnerId: string) => ({ partnerId, side: 'CUSTOMER' }) as const;

export async function readExposure(tx: TenantTx, ctx: TenantContext, id: string) {
  const client = await requireClient(tx, actorOf(ctx).dossierId, id);
  const [b] = client.partnerBalances;
  return exposureView(
    {
      balance: D(b?.balance ?? '0'),
      uninvoiced: D(b?.uninvoicedDeliveries ?? '0'),
      checks: D(b?.checksInPortfolio ?? '0'),
    },
    termsOf(client.account),
  );
}

export async function readClientStatement(
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  period: { from: string; to: string },
) {
  const actor = actorOf(ctx);
  if (period.to < period.from) throw invalidField('to', 'before_start');
  await requireClient(tx, actor.dossierId, id);
  const { opening, entries } = await readStatement(tx, actor, debtOf(id), period);
  let balance = opening;
  const lines = entries.map(({ amount, ...entry }) => {
    balance = balance.plus(amount);
    const isDebit = amount.gt(ZERO);
    return {
      id: entry.id,
      date: entry.date,
      dueDate: entry.dueDate,
      kind: entry.kind,
      reference: entry.reference,
      label: entry.label,
      salesDocumentId: entry.salesDocumentId,
      paymentId: entry.paymentId,
      debit: text4(isDebit ? amount : ZERO),
      credit: text4(isDebit ? ZERO : amount.negated()),
      balance: text4(balance),
    };
  });
  const total = (side: (amount: Money) => boolean) =>
    text4(sum(entries.map((e) => e.amount).filter(side)).abs());
  return {
    clientId: id,
    ...period,
    openingBalance: text4(opening),
    totalDebit: total((amount) => amount.gt(ZERO)),
    totalCredit: total((amount) => amount.lt(ZERO)),
    closingBalance: text4(balance),
    lines,
  };
}

const openOf = (tx: TenantTx, actor: Actor, partnerId?: string) =>
  listEntries(tx, actor, {
    side: 'CUSTOMER',
    onlyOpen: true,
    ...(partnerId === undefined ? {} : { partnerId }),
  });

export async function readClientAging(tx: TenantTx, ctx: TenantContext, id: string) {
  const actor = actorOf(ctx);
  await requireClient(tx, actor.dossierId, id);
  const open = await openOf(tx, actor, id);
  return { asOf: actor.fiscalDate, buckets: agingView(age(open, actor.fiscalDate)) };
}

export async function listOpenItems(tx: TenantTx, ctx: TenantContext, id: string) {
  const actor = actorOf(ctx);
  await requireClient(tx, actor.dossierId, id);
  const debts = (await openOf(tx, actor, id)).filter((entry) => entry.remaining.gt(ZERO));
  return {
    items: debts.map((entry) => ({
      entryId: entry.id,
      kind: entry.kind,
      reference: entry.reference,
      salesDocumentId: entry.salesDocumentId,
      date: entry.date,
      dueDate: entry.dueDate,
      daysOverdue: Math.max(0, daysBetween(entry.dueDate, actor.fiscalDate)),
      amount: text4(entry.amount),
      settled: text4(entry.amount.minus(entry.remaining)),
      remaining: text4(entry.remaining),
    })),
  };
}

const overdueOf = (a: Aging): Money => sum([a.d0to30, a.d31to60, a.d61to90, a.over90]);
const cursorShape = z.tuple([z.string(), z.uuid()]);

/** Largest overdue debt first, then by client id so that pages never overlap. */
export async function listAging(
  tx: TenantTx,
  ctx: TenantContext,
  query: { onlyOverdue: 'true' | 'false'; cursor?: string | undefined; limit: number },
) {
  const actor = actorOf(ctx);
  const open = await openOf(tx, actor);
  const byClient = Map.groupBy(open, (entry: LedgerEntry) => entry.partnerId);
  const rows = [...byClient]
    .map(([clientId, entries]) => {
      const aging = age(entries, actor.fiscalDate);
      return {
        clientId,
        aging,
        overdue: overdueOf(aging),
        oldest: entries.find((entry) => entry.remaining.gt(ZERO))?.dueDate ?? null,
      };
    })
    .filter((row) => query.onlyOverdue === 'false' || row.overdue.gt(ZERO))
    .sort((a, b) => b.overdue.cmp(a.overdue) || (a.clientId < b.clientId ? -1 : 1));

  const after = query.cursor && decodeCursor(cursorShape, query.cursor);
  const start = after
    ? rows.findIndex((row) => {
        const order = row.overdue.cmp(after[0]);
        return order < 0 || (order === 0 && row.clientId > after[1]);
      })
    : 0;
  const page = start < 0 ? [] : rows.slice(start, start + query.limit);
  const last = page.at(-1);
  const partners = await tx.partner.findMany({
    where: { id: { in: page.map((row) => row.clientId) } },
    select: {
      id: true,
      code: true,
      legalName: true,
      legalNameAr: true,
      phone: true,
      partnerBalances: {
        where: { dossierId: actor.dossierId, side: 'CUSTOMER' },
        select: { checksInPortfolio: true },
      },
    },
  });
  const known = new Map(partners.map((partner) => [partner.id, partner]));
  return {
    asOf: actor.fiscalDate,
    totals: agingView(
      age(
        rows.flatMap((row) => byClient.get(row.clientId) ?? []),
        actor.fiscalDate,
      ),
    ),
    items: page.map((row) => {
      const partner = known.get(row.clientId);
      if (!partner) throw new Error(`Ledger entries of an unknown partner ${row.clientId}`);
      return {
        clientId: row.clientId,
        code: partner.code,
        legalName: partner.legalName,
        legalNameAr: partner.legalNameAr,
        phone: partner.phone,
        oldestDueDate: row.oldest,
        buckets: agingView(row.aging),
        checks: text4(D(partner.partnerBalances[0]?.checksInPortfolio ?? '0')),
      };
    }),
    nextCursor:
      last && start + query.limit < rows.length
        ? encodeCursor([text4(last.overdue), last.clientId])
        : null,
  };
}

/** Shows on the client's card until someone with `sales.client.credit` clears it. */
export async function flagBouncedCheck(
  tx: TenantTx,
  actor: Pick<Actor, 'dossierId'>,
  clientId: string,
): Promise<void> {
  await tx.customerAccount.updateMany({
    where: { dossierId: actor.dossierId, partnerId: clientId },
    data: { flaggedForBouncedCheck: true, version: { increment: 1 } },
  });
}
