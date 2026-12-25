import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import type { Actor } from '../actor.js';
import { fromDbDate, fromNullableDate, toDbDate, type IsoDate } from '../domain/calendar.js';
import type { Balance } from '../domain/credit.js';
import { D, text4, type Money } from '../domain/money.js';

/**
 * The customer side of `partner_ledger_entries`, `settlement_allocations` and
 * `partner_balances`. Purchasing owns the supplier side of the same tables.
 */
export type ReceivableKind = Exclude<
  Prisma.PartnerLedgerEntryUncheckedCreateInput['kind'],
  'BL_UNINVOICED'
>;
type Scope = Pick<Actor, 'tenantId' | 'dossierId'>;

/**
 * Locks what a client owes until the commit, and creates the row on first use. Every writer
 * takes this lock before it reads the ledger, so two payments cannot settle the same invoice.
 */
export async function lockBalance(tx: TenantTx, s: Scope, clientId: string): Promise<Balance> {
  await tx.partnerBalance.createMany({
    data: {
      tenantId: s.tenantId,
      dossierId: s.dossierId,
      partnerId: clientId,
      side: 'CUSTOMER',
    },
    skipDuplicates: true,
  });
  const [row] = await tx.$queryRaw<{ balance: string; uninvoiced: string; checks: string }[]>`
    SELECT balance::text, uninvoiced_deliveries::text AS uninvoiced, checks_in_portfolio::text AS checks
      FROM partner_balances
     WHERE tenant_id = ${s.tenantId}::uuid AND dossier_id = ${s.dossierId}::uuid
       AND partner_id = ${clientId}::uuid AND side = 'CUSTOMER'
       FOR NO KEY UPDATE`;
  if (!row) throw new Error('The balance row was just created');
  return { balance: D(row.balance), uninvoiced: D(row.uninvoiced), checks: D(row.checks) };
}

/** Adds to the running figures. The caller holds the lock. */
export async function moveBalance(
  tx: TenantTx,
  actor: Actor,
  clientId: string,
  change: Partial<Balance>,
): Promise<void> {
  await tx.partnerBalance.updateMany({
    where: { dossierId: actor.dossierId, partnerId: clientId, side: 'CUSTOMER' },
    data: {
      ...(change.balance && {
        balance: { increment: text4(change.balance) },
        lastEntryAt: actor.now,
      }),
      ...(change.uninvoiced && { uninvoicedDeliveries: { increment: text4(change.uninvoiced) } }),
      ...(change.checks && { checksInPortfolio: { increment: text4(change.checks) } }),
    },
  });
}

export interface NewEntry {
  readonly clientId: string;
  readonly kind: ReceivableKind;
  /** Positive when the client owes more. */
  readonly amount: Money;
  readonly date: IsoDate;
  readonly dueDate?: IsoDate | null;
  readonly reference?: string | null;
  readonly label?: string | null;
  readonly salesDocumentId?: string | null;
  readonly paymentId?: string | null;
  readonly instrumentId?: string | null;
  readonly reversesId?: string | null;
}

export async function insertEntry(tx: TenantTx, actor: Actor, e: NewEntry): Promise<string> {
  const { id } = await tx.partnerLedgerEntry.create({
    data: {
      tenantId: actor.tenantId,
      dossierId: actor.dossierId,
      partnerId: e.clientId,
      side: 'CUSTOMER',
      kind: e.kind,
      entryDate: toDbDate(e.date),
      dueDate: e.dueDate ? toDbDate(e.dueDate) : null,
      amount: text4(e.amount),
      reference: e.reference ?? null,
      label: e.label ?? null,
      salesDocumentId: e.salesDocumentId ?? null,
      paymentId: e.paymentId ?? null,
      instrumentId: e.instrumentId ?? null,
      reversesId: e.reversesId ?? null,
      createdById: actor.userId,
      createdAt: actor.now,
    },
    select: { id: true },
  });
  return id;
}

/** An entry with what allocations have left of it. Same sign as `amount`. */
export interface LedgerEntry {
  readonly id: string;
  readonly clientId: string;
  readonly kind: ReceivableKind;
  readonly date: IsoDate;
  /** Entries without a due date were due the day they were made. */
  readonly dueDate: IsoDate;
  readonly amount: Money;
  readonly remaining: Money;
  readonly reference: string | null;
  readonly salesDocumentId: string | null;
  readonly paymentId: string | null;
  readonly instrumentId: string | null;
}

interface EntryRow {
  id: string;
  partner_id: string;
  kind: ReceivableKind;
  entry_date: Date;
  due_date: Date | null;
  amount: string;
  remaining: string;
  reference: string | null;
  sales_document_id: string | null;
  payment_id: string | null;
  instrument_id: string | null;
}

export interface EntryFilter {
  readonly clientId?: string;
  readonly ids?: readonly string[];
  readonly salesDocumentId?: string;
  readonly paymentId?: string;
  readonly instrumentId?: string;
  readonly onlyOpen?: boolean;
}

/** Oldest debt first: by due date, then by date, then in the order they were written. */
export async function findEntries(
  tx: TenantTx,
  s: Scope,
  filter: EntryFilter,
): Promise<LedgerEntry[]> {
  const rows = await tx.$queryRaw<EntryRow[]>`
    SELECT * FROM (
      SELECT e.id, e.partner_id, e.kind, e.entry_date, e.due_date, e.amount::text,
             (e.amount - CASE WHEN e.amount > 0
               THEN coalesce((SELECT sum(a.amount) FROM settlement_allocations a
                               WHERE a.tenant_id = e.tenant_id AND a.dossier_id = e.dossier_id AND a.debit_entry_id = e.id), 0)
               ELSE -coalesce((SELECT sum(a.amount) FROM settlement_allocations a
                               WHERE a.tenant_id = e.tenant_id AND a.dossier_id = e.dossier_id AND a.credit_entry_id = e.id), 0)
             END)::text AS remaining,
             e.reference, e.sales_document_id, e.payment_id, e.instrument_id
        FROM partner_ledger_entries e
       WHERE e.tenant_id = ${s.tenantId}::uuid AND e.dossier_id = ${s.dossierId}::uuid AND e.side = 'CUSTOMER'
         AND (${filter.clientId ?? null}::uuid IS NULL OR e.partner_id = ${filter.clientId ?? null}::uuid)
         AND (${filter.ids ? [...filter.ids] : null}::uuid[] IS NULL OR e.id = ANY (${filter.ids ? [...filter.ids] : null}::uuid[]))
         AND (${filter.salesDocumentId ?? null}::uuid IS NULL OR e.sales_document_id = ${filter.salesDocumentId ?? null}::uuid)
         AND (${filter.paymentId ?? null}::uuid IS NULL OR e.payment_id = ${filter.paymentId ?? null}::uuid)
         AND (${filter.instrumentId ?? null}::uuid IS NULL OR e.instrument_id = ${filter.instrumentId ?? null}::uuid)
    ) x
     WHERE NOT ${filter.onlyOpen ?? false} OR x.remaining::numeric <> 0
     ORDER BY coalesce(x.due_date, x.entry_date), x.entry_date, x.id`;
  return rows.map((r) => ({
    id: r.id,
    clientId: r.partner_id,
    kind: r.kind,
    date: fromDbDate(r.entry_date),
    dueDate: fromNullableDate(r.due_date) ?? fromDbDate(r.entry_date),
    amount: D(r.amount),
    remaining: D(r.remaining),
    reference: r.reference,
    salesDocumentId: r.sales_document_id,
    paymentId: r.payment_id,
    instrumentId: r.instrument_id,
  }));
}

export interface NewAllocation {
  readonly debitEntryId: string;
  readonly creditEntryId: string;
  /** Positive, or negative with `reversesId`. */
  readonly amount: Money;
  readonly reversesId?: string;
}

export async function insertAllocations(
  tx: TenantTx,
  actor: Actor,
  date: IsoDate,
  allocations: readonly NewAllocation[],
): Promise<string[]> {
  const ids: string[] = [];
  for (const a of allocations) {
    const { id } = await tx.settlementAllocation.create({
      data: {
        tenantId: actor.tenantId,
        dossierId: actor.dossierId,
        debitEntryId: a.debitEntryId,
        creditEntryId: a.creditEntryId,
        amount: text4(a.amount),
        allocatedOn: toDbDate(date),
        reversesId: a.reversesId ?? null,
        createdById: actor.userId,
        createdAt: actor.now,
      },
      select: { id: true },
    });
    ids.push(id);
  }
  return ids;
}

export interface Allocation {
  readonly id: string;
  readonly debitEntryId: string;
  readonly creditEntryId: string;
  readonly amount: Money;
  readonly date: IsoDate;
}

/** Allocations of these entries that nobody has undone. */
export async function liveAllocations(
  tx: TenantTx,
  s: Scope,
  entryIds: readonly string[],
): Promise<Allocation[]> {
  const rows = await tx.settlementAllocation.findMany({
    where: {
      dossierId: s.dossierId,
      OR: [{ debitEntryId: { in: [...entryIds] } }, { creditEntryId: { in: [...entryIds] } }],
      reversesId: null,
      settlementAllocationsAsReverses: { none: {} },
    },
    orderBy: { id: 'asc' },
  });
  return rows.map((r) => ({
    id: r.id,
    debitEntryId: r.debitEntryId,
    creditEntryId: r.creditEntryId,
    amount: D(r.amount),
    date: fromDbDate(r.allocatedOn),
  }));
}

/**
 * Brings the settlement columns of these documents in line with the ledger. They are
 * projections: `settled_amount` counts money, and an avoir only counts towards the status.
 */
export async function projectSettlement(
  tx: TenantTx,
  s: Scope,
  documentIds: readonly string[],
): Promise<void> {
  if (documentIds.length === 0) return;
  await tx.$executeRaw`
    WITH entry AS (
      SELECT e.id, e.sales_document_id, abs(e.amount) AS amount, e.amount > 0 AS is_debit
        FROM partner_ledger_entries e
       WHERE e.tenant_id = ${s.tenantId}::uuid AND e.dossier_id = ${s.dossierId}::uuid
         AND e.side = 'CUSTOMER' AND e.kind IN ('FACTURE', 'AVOIR')
         AND e.sales_document_id = ANY (${[...documentIds]}::uuid[])),
    used AS (
      SELECT entry.sales_document_id, entry.amount,
             coalesce(sum(a.amount), 0) AS matched,
             coalesce(sum(a.amount) FILTER (WHERE other.kind NOT IN ('FACTURE', 'AVOIR')), 0) AS money
        FROM entry
        LEFT JOIN settlement_allocations a
          ON a.tenant_id = ${s.tenantId}::uuid AND a.dossier_id = ${s.dossierId}::uuid
         AND ((entry.is_debit AND a.debit_entry_id = entry.id) OR (NOT entry.is_debit AND a.credit_entry_id = entry.id))
        LEFT JOIN partner_ledger_entries other
          ON other.tenant_id = a.tenant_id
         AND other.id = CASE WHEN entry.is_debit THEN a.credit_entry_id ELSE a.debit_entry_id END
       GROUP BY entry.sales_document_id, entry.amount)
    UPDATE sales_documents d
       SET settled_amount = used.money,
           settlement_status = (CASE WHEN used.matched >= used.amount THEN 'PAID'
                                     WHEN used.matched > 0 THEN 'PARTIAL' ELSE 'UNPAID' END)::settlement_status,
           updated_at = now()
      FROM used
     WHERE d.tenant_id = ${s.tenantId}::uuid AND d.id = used.sales_document_id`;
}

/** The earliest due date of a debt still open. Kept so that lists can show who is late. */
export async function projectOldestDueDate(
  tx: TenantTx,
  s: Scope,
  clientId: string,
): Promise<void> {
  const open = await findEntries(tx, s, { clientId, onlyOpen: true });
  const oldest = open.find((entry) => entry.remaining.isPositive());
  await tx.partnerBalance.updateMany({
    where: { dossierId: s.dossierId, partnerId: clientId, side: 'CUSTOMER' },
    data: { oldestDueDate: oldest ? toDbDate(oldest.dueDate) : null },
  });
}
