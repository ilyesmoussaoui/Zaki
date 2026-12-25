import type { TenantTx } from '../../../platform/database/index.js';
import { AppError } from '../../../platform/kernel/index.js';
import type { Actor } from '../actor.js';
import type { IsoDate } from '../domain/calendar.js';
import type { Balance } from '../domain/credit.js';
import { min, text4, ZERO, type Money } from '../domain/money.js';
import * as ledger from '../repository/ledger.js';

/**
 * What a client owes. Treasury calls these functions inside its own transaction; it never
 * touches the tables. Each one locks the client's balance first, so calls for one client run one
 * after another, and each leaves the invoices' settlement status right.
 */

export type { LedgerEntry, NewEntry, ReceivableKind } from '../repository/ledger.js';

/** Which debts a credit settles. `OLDEST_FIRST` goes by due date. */
export type AllocationChoice =
  | 'OLDEST_FIRST'
  | 'NONE'
  | readonly { readonly entryId: string; readonly amount: Money }[];

export interface AllocatedPart {
  readonly entryId: string;
  readonly salesDocumentId: string | null;
  readonly reference: string | null;
  readonly amount: Money;
}

export async function readBalance(
  tx: TenantTx,
  actor: Actor,
  clientId: string,
): Promise<Balance> {
  return ledger.lockBalance(tx, actor, clientId);
}

/** Records a debt, or a credit when the amount is negative. Returns the entry's id. */
export async function postReceivable(
  tx: TenantTx,
  actor: Actor,
  entry: ledger.NewEntry,
): Promise<string> {
  await ledger.lockBalance(tx, actor, entry.clientId);
  const id = await ledger.insertEntry(tx, actor, entry);
  await ledger.moveBalance(tx, actor, entry.clientId, { balance: entry.amount });
  await ledger.projectOldestDueDate(tx, actor, entry.clientId);
  return id;
}

/** What `allocateReceivable` would do. Writes nothing. */
export async function planAllocation(
  tx: TenantTx,
  actor: Actor,
  request: { readonly clientId: string; readonly amount: Money; readonly choice: AllocationChoice },
): Promise<AllocatedPart[]> {
  if (request.choice === 'NONE') return [];
  const open = await ledger.findEntries(tx, actor, { clientId: request.clientId, onlyOpen: true });
  const debts = open.filter((entry) => entry.remaining.gt(ZERO));
  const part = (entry: ledger.LedgerEntry, amount: Money): AllocatedPart => ({
    entryId: entry.id,
    salesDocumentId: entry.salesDocumentId,
    reference: entry.reference,
    amount,
  });
  let left = request.amount;
  const parts: AllocatedPart[] = [];
  if (request.choice === 'OLDEST_FIRST') {
    for (const debt of debts) {
      if (left.lte(ZERO)) break;
      const amount = min(left, debt.remaining);
      parts.push(part(debt, amount));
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
    parts.push(part(debt, wanted.amount));
  }
  return parts;
}

/** Matches a credit (payment, avoir) to debts. What is not used stays as the client's advance. */
export async function allocateReceivable(
  tx: TenantTx,
  actor: Actor,
  request: {
    readonly creditEntryId: string;
    readonly choice: AllocationChoice;
    readonly date: IsoDate;
  },
): Promise<AllocatedPart[]> {
  const credit = await lockEntry(tx, actor, request.creditEntryId, 'credit');
  const parts = await planAllocation(tx, actor, {
    clientId: credit.clientId,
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
  await refresh(tx, actor, credit.clientId, [credit, ...parts]);
  return parts;
}

/** Matches money given back to the client with the credit it pays out. */
export async function settleCredits(
  tx: TenantTx,
  actor: Actor,
  request: {
    readonly debitEntryId: string;
    readonly date: IsoDate;
    /** Credits to use first, for example the avoir being refunded. Then the oldest. */
    readonly preferredEntryIds?: readonly string[];
  },
): Promise<void> {
  const debit = await lockEntry(tx, actor, request.debitEntryId, 'debit');
  const open = await ledger.findEntries(tx, actor, { clientId: debit.clientId, onlyOpen: true });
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
  await refresh(tx, actor, debit.clientId, [debit, ...used]);
}

/**
 * Undoes a payment, or a check that bounced. The invoices it had settled are owed again with
 * their original due dates, and an opposite entry closes the payment. Nothing is edited.
 */
export async function reverseReceivable(
  tx: TenantTx,
  actor: Actor,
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

  const live = await ledger.liveAllocations(tx, actor, [entry.id]);
  await ledger.insertAllocations(
    tx,
    actor,
    request.date,
    live.map((a) => ({ ...a, amount: a.amount.negated(), reversesId: a.id })),
  );
  const oppositeId = await ledger.insertEntry(tx, actor, {
    clientId: entry.clientId,
    kind: request.kind,
    amount: entry.amount.negated(),
    date: request.date,
    dueDate: request.date,
    reference: request.reference ?? entry.reference,
    label: request.label ?? null,
    salesDocumentId: entry.salesDocumentId,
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
  await ledger.moveBalance(tx, actor, entry.clientId, { balance: entry.amount.negated() });

  const others = await ledger.findEntries(tx, actor, {
    clientId: entry.clientId,
    ids: live.map((a) => (a.debitEntryId === entry.id ? a.creditEntryId : a.debitEntryId)),
  });
  await refresh(tx, actor, entry.clientId, [entry, ...others]);
  return {
    entryId: oppositeId,
    reopened: live.map((a) => {
      const other = others.find((o) => o.id === a.debitEntryId || o.id === a.creditEntryId);
      if (!other) throw new Error(`Allocation ${a.id} points to no entry`);
      return {
        entryId: other.id,
        salesDocumentId: other.salesDocumentId,
        reference: other.reference,
        amount: a.amount,
      };
    }),
  };
}

/**
 * Checks and drafts held but not cashed. Positive when one is received, negative when the bank
 * pays it, it bounces, or it is handed back. The debt itself moves with the payment entry.
 */
export async function trackChecks(
  tx: TenantTx,
  actor: Actor,
  change: { readonly clientId: string; readonly amount: Money },
): Promise<void> {
  await ledger.lockBalance(tx, actor, change.clientId);
  await ledger.moveBalance(tx, actor, change.clientId, { checks: change.amount });
}

/** Shows on the client's card until someone with `sales.client.credit` clears it. */
export async function flagBouncedCheck(
  tx: TenantTx,
  actor: Actor,
  clientId: string,
): Promise<void> {
  await tx.customerAccount.updateMany({
    where: { dossierId: actor.dossierId, partnerId: clientId },
    data: { flaggedForBouncedCheck: true, version: { increment: 1 } },
  });
}

/** Entries of one client, oldest due first, each with what is left of it. */
export async function listReceivables(
  tx: TenantTx,
  actor: Pick<Actor, 'tenantId' | 'dossierId'>,
  filter: ledger.EntryFilter,
): Promise<ledger.LedgerEntry[]> {
  return ledger.findEntries(tx, actor, filter);
}

async function lockEntry(
  tx: TenantTx,
  actor: Actor,
  entryId: string,
  side: 'credit' | 'debit' | 'any',
): Promise<ledger.LedgerEntry> {
  const [seen] = await ledger.findEntries(tx, actor, { ids: [entryId] });
  if (!seen) throw new AppError('resource.not_found');
  await ledger.lockBalance(tx, actor, seen.clientId);
  // Read again: what is left may have changed while waiting for the lock.
  const [entry] = await ledger.findEntries(tx, actor, { ids: [entryId] });
  if (!entry) throw new Error('A ledger entry is never deleted');
  if ((side === 'credit' && !entry.amount.isNegative()) || (side === 'debit' && entry.amount.isNegative())) {
    throw new Error(`Entry ${entryId} of ${text4(entry.amount)} is not a ${side}`);
  }
  return entry;
}

async function refresh(
  tx: TenantTx,
  actor: Actor,
  clientId: string,
  touched: readonly { readonly salesDocumentId: string | null }[],
): Promise<void> {
  const documents = new Set(touched.flatMap((t) => (t.salesDocumentId ? [t.salesDocumentId] : [])));
  await ledger.projectSettlement(tx, actor, [...documents]);
  await ledger.projectOldestDueDate(tx, actor, clientId);
}
