import type { TenantTx } from '../../../platform/database/index.js';
import { AppError } from '../../../platform/kernel/index.js';
import type { IsoDate } from '../domain/calendar.js';
import { min, text4, ZERO, type Money } from '../domain/money.js';
import type { Balance, LedgerActor, LedgerScope, PartnerRef } from '../ports.js';
import * as ledger from '../repository.js';

/**
 * What clients owe, and what is owed to suppliers. Sales, purchasing and treasury call these
 * functions inside their own transactions and never touch the tables. Each one locks the
 * partner's balance first, so calls for one partner run one after another, and each leaves the
 * settlement status of the invoices right.
 */

export type { LedgerEntry, NewEntry, LedgerKind } from '../repository.js';

/** Which debts a credit settles. `OLDEST_FIRST` goes by due date. */
export type AllocationChoice =
  'OLDEST_FIRST' | 'NONE' | readonly { readonly entryId: string; readonly amount: Money }[];

interface DocumentRef {
  readonly salesDocumentId: string | null;
  readonly purchaseDocumentId: string | null;
}
export interface AllocatedPart extends DocumentRef {
  readonly entryId: string;
  /** The document's number. */
  readonly reference: string | null;
  readonly amount: Money;
}

export async function lockBalance(
  tx: TenantTx,
  scope: LedgerScope,
  ref: PartnerRef,
): Promise<Balance> {
  return ledger.lockBalance(tx, scope, ref);
}

/** Records a debt, or a credit when the amount is negative. Returns the entry's id. */
export async function postEntry(
  tx: TenantTx,
  actor: LedgerActor,
  entry: ledger.NewEntry,
): Promise<string> {
  await ledger.lockBalance(tx, actor, entry);
  const id = await ledger.insertEntry(tx, actor, entry);
  await ledger.moveBalance(tx, actor, entry, { balance: entry.amount });
  await ledger.projectOldestDueDate(tx, actor, entry);
  return id;
}

/** What `allocate` would do. Writes nothing. */
export async function planAllocation(
  tx: TenantTx,
  actor: LedgerActor,
  request: PartnerRef & { readonly amount: Money; readonly choice: AllocationChoice },
): Promise<AllocatedPart[]> {
  if (request.choice === 'NONE') return [];
  const open = await ledger.findEntries(tx, actor, {
    partnerId: request.partnerId,
    side: request.side,
    onlyOpen: true,
  });
  const debts = open.filter((entry) => entry.remaining.gt(ZERO));
  let left = request.amount;
  const parts: AllocatedPart[] = [];
  if (request.choice === 'OLDEST_FIRST') {
    for (const debt of debts) {
      if (left.lte(ZERO)) break;
      const amount = min(left, debt.remaining);
      parts.push(partOf(debt, amount));
      left = left.minus(amount);
    }
    return parts;
  }
  const seen = new Set<string>();
  for (const [index, wanted] of request.choice.entries()) {
    const debt = debts.find((entry) => entry.id === wanted.entryId);
    const refuse = (code: string) =>
      new AppError('request.invalid', { fields: [{ path: `allocate.${index}`, code }] });
    if (!debt || seen.has(debt.id)) throw refuse('not_open');
    seen.add(debt.id);
    if (wanted.amount.lte(ZERO) || wanted.amount.gt(debt.remaining)) throw refuse('exceeds_debt');
    left = left.minus(wanted.amount);
    if (left.lt(ZERO)) throw refuse('exceeds_payment');
    parts.push(partOf(debt, wanted.amount));
  }
  return parts;
}

/** Matches a credit (payment, avoir) to debts. What is not used stays as an advance. */
export async function allocate(
  tx: TenantTx,
  actor: LedgerActor,
  request: {
    readonly creditEntryId: string;
    readonly choice: AllocationChoice;
    readonly date: IsoDate;
  },
): Promise<AllocatedPart[]> {
  const credit = await lockEntry(tx, actor, request.creditEntryId, 'credit');
  const parts = await planAllocation(tx, actor, {
    partnerId: credit.partnerId,
    side: credit.side,
    amount: credit.remaining.negated(),
    choice: request.choice,
  });
  await ledger.insertAllocations(
    tx,
    actor,
    request.date,
    parts.map((p) => ({
      debitEntryId: p.entryId,
      creditEntryId: credit.id,
      amount: p.amount,
    })),
  );
  await refresh(tx, actor, credit, [credit, ...parts]);
  return parts;
}

/** Matches money given back with the credit it pays out. */
export async function settleCredits(
  tx: TenantTx,
  actor: LedgerActor,
  request: {
    readonly debitEntryId: string;
    readonly date: IsoDate;
    /** Credits to use first, for example the avoir being refunded. Then the oldest. */
    readonly preferredEntryIds?: readonly string[];
  },
): Promise<void> {
  const debit = await lockEntry(tx, actor, request.debitEntryId, 'debit');
  const open = await ledger.findEntries(tx, actor, {
    partnerId: debit.partnerId,
    side: debit.side,
    onlyOpen: true,
  });
  const preferred = request.preferredEntryIds ?? [];
  const rank = (id: string) => (preferred.includes(id) ? preferred.indexOf(id) : preferred.length);
  const credits = open
    .filter((entry) => entry.remaining.lt(ZERO))
    .sort((a, b) => rank(a.id) - rank(b.id));
  let left = debit.remaining;
  const used: ledger.LedgerEntry[] = [];
  const allocations: ledger.NewAllocation[] = [];
  for (const credit of credits) {
    if (left.lte(ZERO)) break;
    const amount = min(left, credit.remaining.negated());
    allocations.push({ debitEntryId: debit.id, creditEntryId: credit.id, amount });
    used.push(credit);
    left = left.minus(amount);
  }
  await ledger.insertAllocations(tx, actor, request.date, allocations);
  await refresh(tx, actor, debit, [debit, ...used]);
}

/**
 * Undoes a payment, or a check that bounced. The invoices it had settled are owed again with
 * their original due dates, and an opposite entry closes the payment. Nothing is edited.
 */
export async function reverseEntry(
  tx: TenantTx,
  actor: LedgerActor,
  request: {
    readonly entryId: string;
    readonly kind: 'BOUNCED_CHECK' | 'REVERSAL';
    readonly date: IsoDate;
    readonly reference?: string | null;
    readonly label?: string | null;
    readonly paymentId?: string | null;
    readonly instrumentId?: string | null;
  },
): Promise<{ entryId: string; reopened: AllocatedPart[] }> {
  const entry = await lockEntry(tx, actor, request.entryId, 'any');
  const already = await tx.partnerLedgerEntry.count({ where: { reversesId: entry.id } });
  if (already > 0) throw new AppError('resource.invalid_state', { params: { state: 'REVERSED' } });

  const live = await ledger.findAllocations(tx, actor, [entry.id]);
  await ledger.insertAllocations(
    tx,
    actor,
    request.date,
    live.map((a) => ({ ...a, amount: a.amount.negated(), reversesId: a.id })),
  );
  const oppositeId = await ledger.insertEntry(tx, actor, {
    partnerId: entry.partnerId,
    side: entry.side,
    kind: request.kind,
    amount: entry.amount.negated(),
    date: request.date,
    dueDate: request.date,
    reference: request.reference ?? entry.reference,
    label: request.label ?? null,
    salesDocumentId: entry.salesDocumentId,
    purchaseDocumentId: entry.purchaseDocumentId,
    paymentId: request.paymentId ?? entry.paymentId,
    instrumentId: request.instrumentId ?? entry.instrumentId,
    reversesId: entry.id,
  });
  const isCredit = entry.amount.lt(ZERO);
  await ledger.insertAllocations(tx, actor, request.date, [
    {
      debitEntryId: isCredit ? oppositeId : entry.id,
      creditEntryId: isCredit ? entry.id : oppositeId,
      amount: entry.amount.abs(),
    },
  ]);
  await ledger.moveBalance(tx, actor, entry, { balance: entry.amount.negated() });

  const others = await ledger.findEntries(tx, actor, {
    partnerId: entry.partnerId,
    side: entry.side,
    ids: live.map((a) => (a.debitEntryId === entry.id ? a.creditEntryId : a.debitEntryId)),
  });
  await refresh(tx, actor, entry, [entry, ...others]);
  return {
    entryId: oppositeId,
    reopened: live.map((a) => {
      const other = others.find((o) => o.id === a.debitEntryId || o.id === a.creditEntryId);
      if (!other) throw new Error(`Allocation ${a.id} points to no entry`);
      return partOf(other, a.amount);
    }),
  };
}

/**
 * Checks and drafts held but not cashed. Positive when one is received, negative when the bank
 * pays it, it bounces, or it is handed back. The debt itself moves with the payment entry.
 */
export async function trackChecks(
  tx: TenantTx,
  actor: LedgerActor,
  change: PartnerRef & { readonly amount: Money },
): Promise<void> {
  await ledger.lockBalance(tx, actor, change);
  await ledger.moveBalance(tx, actor, change, { checks: change.amount });
}

/** Entries, oldest due first, each with what is left of it. */
export async function listEntries(
  tx: TenantTx,
  scope: LedgerScope,
  filter: ledger.EntryFilter,
): Promise<ledger.LedgerEntry[]> {
  return ledger.findEntries(tx, scope, filter);
}

/** One entry's side of a match. */
export interface Match extends AllocatedPart {
  readonly date: IsoDate;
}

/**
 * What an entry settles, or is settled by. Matches that were undone are left out, unless
 * `asWritten` asks for those made at one instant, as a receipt's hash recorded them.
 */
export async function listMatches(
  tx: TenantTx,
  scope: LedgerScope,
  entryId: string,
  options: { readonly asWritten?: Date } = {},
): Promise<Match[]> {
  const matches = await ledger.findAllocations(tx, scope, [entryId], options.asWritten);
  const otherId = (a: ledger.Allocation) =>
    a.debitEntryId === entryId ? a.creditEntryId : a.debitEntryId;
  const others = await ledger.findEntries(tx, scope, { ids: matches.map(otherId) });
  return matches.map((a) => {
    const other = others.find((entry) => entry.id === otherId(a));
    if (!other) throw new Error(`Allocation ${a.id} points to no entry`);
    return { ...partOf(other, a.amount), date: a.date };
  });
}

export const readStatement = ledger.readStatement;

const partOf = (entry: ledger.LedgerEntry, amount: Money): AllocatedPart => ({
  entryId: entry.id,
  salesDocumentId: entry.salesDocumentId,
  purchaseDocumentId: entry.purchaseDocumentId,
  reference: entry.reference,
  amount,
});

async function lockEntry(
  tx: TenantTx,
  actor: LedgerActor,
  entryId: string,
  side: 'credit' | 'debit' | 'any',
): Promise<ledger.LedgerEntry> {
  const [seen] = await ledger.findEntries(tx, actor, { ids: [entryId] });
  if (!seen) throw new AppError('resource.not_found');
  await ledger.lockBalance(tx, actor, seen);
  // Read again: what is left may have changed while waiting for the lock.
  const [entry] = await ledger.findEntries(tx, actor, { ids: [entryId] });
  if (!entry) throw new Error('A ledger entry is never deleted');
  if (
    (side === 'credit' && !entry.amount.isNegative()) ||
    (side === 'debit' && entry.amount.isNegative())
  ) {
    throw new Error(`Entry ${entryId} of ${text4(entry.amount)} is not a ${side}`);
  }
  return entry;
}

async function refresh(
  tx: TenantTx,
  actor: LedgerActor,
  ref: PartnerRef,
  touched: readonly DocumentRef[],
): Promise<void> {
  const ids = (key: keyof DocumentRef) => [
    ...new Set(touched.flatMap((t) => (t[key] ? [t[key]] : []))),
  ];
  await ledger.projectSettlement(tx, actor, {
    sales: ids('salesDocumentId'),
    purchases: ids('purchaseDocumentId'),
  });
  await ledger.projectOldestDueDate(tx, actor, ref);
}
