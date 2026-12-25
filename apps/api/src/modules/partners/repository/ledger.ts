import type { $Enums, TenantTx } from '../../../platform/database/index.js';
import type { DossierContext, ValidationScope } from '../../../platform/kernel/index.js';
import type { CustomerMatch, LedgerKind, NewLedgerEntry } from '../contract.js';
import { fromDbDate, fromNullableDate, toDbDate, type IsoDate } from '../domain/calendar.js';
import { D, text4, type Money } from '../domain/money.js';

export type Company = Pick<DossierContext, 'tenantId' | 'dossierId'>;
export interface Account {
  readonly partnerId: string;
  readonly side: $Enums.LedgerSide;
}

const accountOf = (c: Company, a: Account) => ({
  dossierId: c.dossierId,
  partnerId: a.partnerId,
  side: a.side,
});

function kindOf(kind: $Enums.LedgerEntryKind): LedgerKind {
  if (kind === 'BL_UNINVOICED') throw new Error('Uninvoiced deliveries are not ledger entries');
  return kind;
}

export interface Balance {
  readonly balance: Money;
  readonly uninvoiced: Money;
  readonly checks: Money;
}

export async function readBalance(tx: TenantTx, c: Company, account: Account) {
  const row = await tx.partnerBalance.findFirst({ where: accountOf(c, account) });
  return {
    balance: D(row?.balance ?? '0'),
    uninvoiced: D(row?.uninvoicedDeliveries ?? '0'),
    checks: D(row?.checksInPortfolio ?? '0'),
    oldestDueDate: fromNullableDate(row?.oldestDueDate ?? null),
  };
}

/** Adds to the running figures, and creates the row on first use. */
export async function moveBalance(
  tx: TenantTx,
  v: ValidationScope,
  account: Account,
  change: Partial<Balance>,
): Promise<void> {
  const key = accountOf(v, account);
  await tx.partnerBalance.createMany({
    data: { tenantId: v.tenantId, ...key },
    skipDuplicates: true,
  });
  await tx.partnerBalance.updateMany({
    where: key,
    data: {
      ...(change.balance && {
        balance: { increment: text4(change.balance) },
        lastEntryAt: v.now,
      }),
      ...(change.uninvoiced && { uninvoicedDeliveries: { increment: text4(change.uninvoiced) } }),
      ...(change.checks && { checksInPortfolio: { increment: text4(change.checks) } }),
    },
  });
}

export async function insertEntry(
  tx: TenantTx,
  v: ValidationScope,
  e: NewLedgerEntry,
): Promise<string> {
  const { id } = await tx.partnerLedgerEntry.create({
    data: {
      tenantId: v.tenantId,
      dossierId: v.dossierId,
      partnerId: e.partnerId,
      side: e.side,
      kind: e.kind,
      entryDate: toDbDate(e.date),
      dueDate: e.dueDate === null ? null : toDbDate(e.dueDate),
      amount: e.amount,
      reference: e.reference,
      label: e.label,
      salesDocumentId: e.salesDocumentId ?? null,
      purchaseDocumentId: e.purchaseDocumentId ?? null,
      paymentId: e.paymentId ?? null,
      instrumentId: e.instrumentId ?? null,
      reversesId: e.reversesId ?? null,
      createdById: v.userId,
      createdAt: v.now,
    },
    select: { id: true },
  });
  return id;
}

/** An entry with what allocations have left of it. `remaining` has the sign of `amount`. */
export interface Entry extends Account {
  readonly id: string;
  readonly kind: LedgerKind;
  readonly date: IsoDate;
  readonly dueDate: IsoDate | null;
  readonly amount: Money;
  readonly remaining: Money;
  readonly reference: string | null;
  readonly salesDocumentId: string | null;
  readonly purchaseDocumentId: string | null;
  readonly paymentId: string | null;
  readonly reversesId: string | null;
}

export interface EntryFilter {
  readonly partnerId?: string;
  readonly side?: $Enums.LedgerSide;
  readonly ids?: readonly string[] | undefined;
  readonly documentIds?: readonly string[] | undefined;
  readonly paymentIds?: readonly string[];
  readonly onlyOpen?: boolean;
  /** Leaves out entries and allocations of later days. */
  readonly asOf?: IsoDate | undefined;
}

interface EntryRow {
  id: string;
  partner_id: string;
  side: $Enums.LedgerSide;
  kind: $Enums.LedgerEntryKind;
  entry_date: Date;
  due_date: Date | null;
  amount: string;
  remaining: string;
  reference: string | null;
  sales_document_id: string | null;
  purchase_document_id: string | null;
  payment_id: string | null;
  reverses_id: string | null;
}

/** By due date, or by date for an entry that has none, then in the order they were written. */
export async function findEntries(tx: TenantTx, c: Company, filter: EntryFilter): Promise<Entry[]> {
  const list = (ids: readonly string[] | undefined) => (ids ? [...ids] : null);
  const partnerId = filter.partnerId ?? null;
  const side = filter.side ?? null;
  const ids = list(filter.ids);
  const documentIds = list(filter.documentIds);
  const paymentIds = list(filter.paymentIds);
  const asOf = filter.asOf ?? null;
  const rows = await tx.$queryRaw<EntryRow[]>`
    WITH entries AS (
      SELECT e.*,
             e.amount - sign(e.amount) * coalesce((
               SELECT sum(a.amount) FROM settlement_allocations a
                WHERE a.tenant_id = e.tenant_id AND a.dossier_id = e.dossier_id
                  AND (${asOf}::date IS NULL OR a.allocated_on <= ${asOf}::date)
                  AND ((e.amount > 0 AND a.debit_entry_id = e.id)
                    OR (e.amount < 0 AND a.credit_entry_id = e.id))), 0) AS remaining
        FROM partner_ledger_entries e
       WHERE e.tenant_id = ${c.tenantId}::uuid AND e.dossier_id = ${c.dossierId}::uuid
         AND (${asOf}::date IS NULL OR e.entry_date <= ${asOf}::date)
         AND (${side}::ledger_side IS NULL OR e.side = ${side}::ledger_side)
         AND (${partnerId}::uuid IS NULL OR e.partner_id = ${partnerId}::uuid)
         AND (${ids}::uuid[] IS NULL OR e.id = ANY (${ids}::uuid[]))
         AND (${paymentIds}::uuid[] IS NULL OR e.payment_id = ANY (${paymentIds}::uuid[]))
         AND (${documentIds}::uuid[] IS NULL OR e.sales_document_id = ANY (${documentIds}::uuid[])
              OR e.purchase_document_id = ANY (${documentIds}::uuid[]))
    )
    SELECT id, partner_id, side, kind, entry_date, due_date, amount::text, remaining::text,
           reference, sales_document_id, purchase_document_id, payment_id, reverses_id
      FROM entries
     WHERE NOT ${filter.onlyOpen ?? false} OR remaining <> 0
     ORDER BY coalesce(due_date, entry_date), entry_date, created_at, id`;
  return rows.map((r) => ({
    id: r.id,
    partnerId: r.partner_id,
    side: r.side,
    kind: kindOf(r.kind),
    date: fromDbDate(r.entry_date),
    dueDate: fromNullableDate(r.due_date),
    amount: D(r.amount),
    remaining: D(r.remaining),
    reference: r.reference,
    salesDocumentId: r.sales_document_id,
    purchaseDocumentId: r.purchase_document_id,
    paymentId: r.payment_id,
    reversesId: r.reverses_id,
  }));
}

export async function isReversed(tx: TenantTx, entryId: string): Promise<boolean> {
  return (await tx.partnerLedgerEntry.count({ where: { reversesId: entryId } })) > 0;
}

/** An opening balance is brought in once. After a reversal it can be entered again. */
export async function hasOpening(tx: TenantTx, c: Company, account: Account): Promise<boolean> {
  const openings = await tx.partnerLedgerEntry.count({
    where: {
      ...accountOf(c, account),
      kind: 'OPENING',
      partnerLedgerEntriesAsReverses: { none: {} },
    },
  });
  return openings > 0;
}

export interface NewAllocation {
  readonly debitEntryId: string;
  readonly creditEntryId: string;
  /** Positive, or negative with `reversesId`. */
  readonly amount: Money;
  readonly reversesId?: string;
}

export async function insertAllocation(
  tx: TenantTx,
  v: ValidationScope,
  date: IsoDate,
  a: NewAllocation,
): Promise<string> {
  const { id } = await tx.settlementAllocation.create({
    data: {
      tenantId: v.tenantId,
      dossierId: v.dossierId,
      debitEntryId: a.debitEntryId,
      creditEntryId: a.creditEntryId,
      amount: text4(a.amount),
      allocatedOn: toDbDate(date),
      reversesId: a.reversesId ?? null,
      createdById: v.userId,
      createdAt: v.now,
    },
    select: { id: true },
  });
  return id;
}

export interface Allocation {
  readonly id: string;
  readonly debitEntryId: string;
  readonly creditEntryId: string;
  readonly amount: Money;
  readonly date: IsoDate;
  readonly at: Date;
  /** A later opposite row undid it. */
  readonly released: boolean;
}

/** Without the opposite rows themselves. */
export async function findAllocations(
  tx: TenantTx,
  c: Company,
  entryIds: readonly string[],
): Promise<Allocation[]> {
  const among = { in: [...entryIds] };
  const rows = await tx.settlementAllocation.findMany({
    where: {
      dossierId: c.dossierId,
      OR: [{ debitEntryId: among }, { creditEntryId: among }],
      reversesId: null,
    },
    include: { _count: { select: { settlementAllocationsAsReverses: true } } },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return rows.map((r) => ({
    id: r.id,
    debitEntryId: r.debitEntryId,
    creditEntryId: r.creditEntryId,
    amount: D(r.amount),
    date: fromDbDate(r.allocatedOn),
    at: r.createdAt,
    released: r._count.settlementAllocationsAsReverses > 0,
  }));
}

export async function findCustomerMatches(
  tx: TenantTx,
  c: Company,
  request: { readonly from: IsoDate; readonly to: IsoDate; readonly paymentIds: readonly string[] },
): Promise<CustomerMatch[]> {
  const paid = { paymentId: { in: [...request.paymentIds] } };
  const side = {
    select: {
      id: true,
      kind: true,
      salesDocumentId: true,
      paymentId: true,
      reversesId: true,
    },
  } as const;
  const rows = await tx.settlementAllocation.findMany({
    where: {
      dossierId: c.dossierId,
      debitEntry: { side: 'CUSTOMER' },
      OR: [
        { allocatedOn: { gte: toDbDate(request.from), lte: toDbDate(request.to) } },
        { creditEntry: paid },
        { debitEntry: paid },
      ],
    },
    include: {
      debitEntry: side,
      creditEntry: side,
      _count: { select: { settlementAllocationsAsReverses: true } },
    },
    orderBy: [{ allocatedOn: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  const end = (e: (typeof rows)[number]['debitEntry']) => ({
    kind: kindOf(e.kind),
    salesDocumentId: e.salesDocumentId,
    paymentId: e.paymentId,
  });
  return rows
    .filter(({ debitEntry: d, creditEntry: k }) => d.reversesId !== k.id && k.reversesId !== d.id)
    .map((r) => ({
      id: r.id,
      date: fromDbDate(r.allocatedOn),
      amount: text4(D(r.amount)),
      reversesId: r.reversesId,
      released: r._count.settlementAllocationsAsReverses > 0,
      debit: end(r.debitEntry),
      credit: end(r.creditEntry),
    }));
}

/** The earliest due date of a debt still open. Kept so that lists can show who is late. */
export async function refreshOldestDueDate(
  tx: TenantTx,
  c: Company,
  account: Account,
): Promise<void> {
  const open = await findEntries(tx, c, { ...account, onlyOpen: true });
  const oldest = open.find((entry) => entry.remaining.isPositive());
  await tx.partnerBalance.updateMany({
    where: accountOf(c, account),
    data: { oldestDueDate: oldest ? toDbDate(oldest.dueDate ?? oldest.date) : null },
  });
}

/** Everything written up to the end of a day, for one side of the company. */
export async function sideBalanceOn(
  tx: TenantTx,
  c: Company,
  side: $Enums.LedgerSide,
  asOf: IsoDate,
): Promise<string> {
  const { _sum } = await tx.partnerLedgerEntry.aggregate({
    where: { dossierId: c.dossierId, side, entryDate: { lte: toDbDate(asOf) } },
    _sum: { amount: true },
  });
  return text4(D(_sum.amount ?? '0'));
}

export async function readStatement(
  tx: TenantTx,
  c: Company,
  account: Account,
  period: { readonly from: IsoDate; readonly to: IsoDate },
) {
  const mine = accountOf(c, account);
  const before = await tx.partnerLedgerEntry.aggregate({
    where: { ...mine, entryDate: { lt: toDbDate(period.from) } },
    _sum: { amount: true },
  });
  const rows = await tx.partnerLedgerEntry.findMany({
    where: { ...mine, entryDate: { gte: toDbDate(period.from), lte: toDbDate(period.to) } },
    orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  return {
    opening: text4(D(before._sum.amount ?? '0')),
    entries: rows.map((r) => ({
      id: r.id,
      kind: kindOf(r.kind),
      date: fromDbDate(r.entryDate),
      dueDate: fromNullableDate(r.dueDate),
      amount: text4(D(r.amount)),
      reference: r.reference,
      label: r.label,
      salesDocumentId: r.salesDocumentId,
      purchaseDocumentId: r.purchaseDocumentId,
      paymentId: r.paymentId,
    })),
  };
}
