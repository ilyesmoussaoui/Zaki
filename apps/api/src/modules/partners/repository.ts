import { Prisma, type TenantTx } from '../../platform/database/index.js';
import type { Balance, LedgerActor, LedgerScope, LedgerSide, PartnerRef } from './ports.js';
import { fromDbDate, fromNullableDate, toDbDate, type IsoDate } from './domain/calendar.js';
import { D, text4, type Money } from './domain/money.js';

export type LedgerKind = Exclude<
  Prisma.PartnerLedgerEntryUncheckedCreateInput['kind'],
  'BL_UNINVOICED'
>;

/**
 * Locks what a partner owes, or what we owe them, until the commit, and creates the row on first use. Every writer
 * takes this lock before it reads the ledger, so two payments cannot settle the same invoice.
 */
export async function lockBalance(tx: TenantTx, s: LedgerScope, ref: PartnerRef): Promise<Balance> {
  await tx.partnerBalance.createMany({
    data: {
      tenantId: s.tenantId,
      dossierId: s.dossierId,
      partnerId: ref.partnerId,
      side: ref.side,
    },
    skipDuplicates: true,
  });
  const [row] = await tx.$queryRaw<{ balance: string; uninvoiced: string; checks: string }[]>`
    SELECT balance::text, uninvoiced_deliveries::text AS uninvoiced, checks_in_portfolio::text AS checks
      FROM partner_balances
     WHERE tenant_id = ${s.tenantId}::uuid AND dossier_id = ${s.dossierId}::uuid
       AND partner_id = ${ref.partnerId}::uuid AND side = ${ref.side}::ledger_side
       FOR NO KEY UPDATE`;
  if (!row) throw new Error('The balance row was just created');
  return { balance: D(row.balance), uninvoiced: D(row.uninvoiced), checks: D(row.checks) };
}

/** Adds to the running figures. The caller holds the lock. */
export async function moveBalance(
  tx: TenantTx,
  actor: LedgerActor,
  ref: PartnerRef,
  change: Partial<Balance>,
): Promise<void> {
  await tx.partnerBalance.updateMany({
    where: { dossierId: actor.dossierId, partnerId: ref.partnerId, side: ref.side },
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

export interface NewEntry extends PartnerRef {
  readonly kind: LedgerKind;
  /** Positive when the debt grows: the client's on the customer side, ours on the supplier side. */
  readonly amount: Money;
  readonly date: IsoDate;
  readonly dueDate?: IsoDate | null;
  readonly reference?: string | null;
  readonly label?: string | null;
  readonly salesDocumentId?: string | null;
  readonly purchaseDocumentId?: string | null;
  readonly paymentId?: string | null;
  readonly instrumentId?: string | null;
  readonly reversesId?: string | null;
}

export async function insertEntry(tx: TenantTx, actor: LedgerActor, e: NewEntry): Promise<string> {
  const { id } = await tx.partnerLedgerEntry.create({
    data: {
      tenantId: actor.tenantId,
      dossierId: actor.dossierId,
      partnerId: e.partnerId,
      side: e.side,
      kind: e.kind,
      entryDate: toDbDate(e.date),
      dueDate: e.dueDate ? toDbDate(e.dueDate) : null,
      amount: text4(e.amount),
      reference: e.reference ?? null,
      label: e.label ?? null,
      salesDocumentId: e.salesDocumentId ?? null,
      purchaseDocumentId: e.purchaseDocumentId ?? null,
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
export interface LedgerEntry extends PartnerRef {
  readonly id: string;
  readonly kind: LedgerKind;
  readonly date: IsoDate;
  /** Entries without a due date were due the day they were made. */
  readonly dueDate: IsoDate;
  readonly amount: Money;
  readonly remaining: Money;
  readonly reference: string | null;
  readonly salesDocumentId: string | null;
  readonly purchaseDocumentId: string | null;
  readonly paymentId: string | null;
  readonly instrumentId: string | null;
}

interface EntryRow {
  id: string;
  partner_id: string;
  side: LedgerSide;
  kind: LedgerKind;
  entry_date: Date;
  due_date: Date | null;
  amount: string;
  remaining: string;
  reference: string | null;
  sales_document_id: string | null;
  purchase_document_id: string | null;
  payment_id: string | null;
  instrument_id: string | null;
}

export interface EntryFilter {
  readonly partnerId?: string;
  readonly side?: LedgerSide;
  readonly ids?: readonly string[];
  readonly salesDocumentId?: string;
  readonly purchaseDocumentId?: string;
  readonly paymentId?: string;
  readonly instrumentId?: string;
  readonly onlyOpen?: boolean;
}

/** Oldest debt first: by due date, then by date, then in the order they were written. */
export async function findEntries(
  tx: TenantTx,
  s: LedgerScope,
  filter: EntryFilter,
): Promise<LedgerEntry[]> {
  const rows = await tx.$queryRaw<EntryRow[]>`
    SELECT * FROM (
      SELECT e.id, e.partner_id, e.side, e.kind, e.entry_date, e.due_date, e.amount::text,
             (e.amount - CASE WHEN e.amount > 0
               THEN coalesce((SELECT sum(a.amount) FROM settlement_allocations a
                               WHERE a.tenant_id = e.tenant_id AND a.dossier_id = e.dossier_id AND a.debit_entry_id = e.id), 0)
               ELSE -coalesce((SELECT sum(a.amount) FROM settlement_allocations a
                               WHERE a.tenant_id = e.tenant_id AND a.dossier_id = e.dossier_id AND a.credit_entry_id = e.id), 0)
             END)::text AS remaining,
             e.reference, e.sales_document_id, e.purchase_document_id, e.payment_id, e.instrument_id
        FROM partner_ledger_entries e
       WHERE e.tenant_id = ${s.tenantId}::uuid AND e.dossier_id = ${s.dossierId}::uuid
         AND (${filter.side ?? null}::ledger_side IS NULL OR e.side = ${filter.side ?? null}::ledger_side)
         AND (${filter.partnerId ?? null}::uuid IS NULL OR e.partner_id = ${filter.partnerId ?? null}::uuid)
         AND (${filter.ids ? [...filter.ids] : null}::uuid[] IS NULL OR e.id = ANY (${filter.ids ? [...filter.ids] : null}::uuid[]))
         AND (${filter.salesDocumentId ?? null}::uuid IS NULL OR e.sales_document_id = ${filter.salesDocumentId ?? null}::uuid)
         AND (${filter.purchaseDocumentId ?? null}::uuid IS NULL OR e.purchase_document_id = ${filter.purchaseDocumentId ?? null}::uuid)
         AND (${filter.paymentId ?? null}::uuid IS NULL OR e.payment_id = ${filter.paymentId ?? null}::uuid)
         AND (${filter.instrumentId ?? null}::uuid IS NULL OR e.instrument_id = ${filter.instrumentId ?? null}::uuid)
    ) x
     WHERE NOT ${filter.onlyOpen ?? false} OR x.remaining::numeric <> 0
     ORDER BY coalesce(x.due_date, x.entry_date), x.entry_date, x.id`;
  return rows.map((r) => ({
    id: r.id,
    partnerId: r.partner_id,
    side: r.side,
    kind: r.kind,
    date: fromDbDate(r.entry_date),
    dueDate: fromNullableDate(r.due_date) ?? fromDbDate(r.entry_date),
    amount: D(r.amount),
    remaining: D(r.remaining),
    reference: r.reference,
    salesDocumentId: r.sales_document_id,
    purchaseDocumentId: r.purchase_document_id,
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
  actor: LedgerActor,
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

/** Allocations of these entries that nobody has undone, or all those written at `asWritten`. */
export async function findAllocations(
  tx: TenantTx,
  s: LedgerScope,
  entryIds: readonly string[],
  asWritten?: Date,
): Promise<Allocation[]> {
  const rows = await tx.settlementAllocation.findMany({
    where: {
      dossierId: s.dossierId,
      OR: [{ debitEntryId: { in: [...entryIds] } }, { creditEntryId: { in: [...entryIds] } }],
      reversesId: null,
      ...(asWritten ? { createdAt: asWritten } : { settlementAllocationsAsReverses: { none: {} } }),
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
  s: LedgerScope,
  documents: { readonly sales: readonly string[]; readonly purchases: readonly string[] },
): Promise<void> {
  if (documents.sales.length > 0) {
    await tx.$executeRaw`
      UPDATE sales_documents d SET ${settled}, updated_at = now()
        FROM (${settlementOf(s, 'CUSTOMER', documents.sales)}) used
       WHERE d.tenant_id = ${s.tenantId}::uuid AND d.id = used.document_id`;
  }
  if (documents.purchases.length > 0) {
    await tx.$executeRaw`
      UPDATE purchase_documents d SET ${settled}, updated_at = now()
        FROM (${settlementOf(s, 'SUPPLIER', documents.purchases)}) used
       WHERE d.tenant_id = ${s.tenantId}::uuid AND d.id = used.document_id`;
  }
}

const settled = Prisma.sql`
  settled_amount = used.money,
  settlement_status = (CASE WHEN used.matched >= used.amount THEN 'PAID'
                            WHEN used.matched > 0 THEN 'PARTIAL' ELSE 'UNPAID' END)::settlement_status`;

const settlementOf = (s: LedgerScope, side: LedgerSide, ids: readonly string[]) => Prisma.sql`
  SELECT entry.document_id, entry.amount,
         coalesce(sum(a.amount), 0) AS matched,
         coalesce(sum(a.amount) FILTER (WHERE other.kind NOT IN ('FACTURE', 'AVOIR')), 0) AS money
    FROM (SELECT e.id, coalesce(e.sales_document_id, e.purchase_document_id) AS document_id,
                 abs(e.amount) AS amount, e.amount > 0 AS is_debit
            FROM partner_ledger_entries e
           WHERE e.tenant_id = ${s.tenantId}::uuid AND e.dossier_id = ${s.dossierId}::uuid
             AND e.side = ${side}::ledger_side AND e.kind IN ('FACTURE', 'AVOIR')
             AND coalesce(e.sales_document_id, e.purchase_document_id) = ANY (${[...ids]}::uuid[])) entry
    LEFT JOIN settlement_allocations a
      ON a.tenant_id = ${s.tenantId}::uuid AND a.dossier_id = ${s.dossierId}::uuid
     AND ((entry.is_debit AND a.debit_entry_id = entry.id) OR (NOT entry.is_debit AND a.credit_entry_id = entry.id))
    LEFT JOIN partner_ledger_entries other
      ON other.tenant_id = a.tenant_id
     AND other.id = CASE WHEN entry.is_debit THEN a.credit_entry_id ELSE a.debit_entry_id END
   GROUP BY entry.document_id, entry.amount`;

/** The earliest due date of a debt still open. Kept so that lists can show who is late. */
export async function projectOldestDueDate(
  tx: TenantTx,
  s: LedgerScope,
  ref: PartnerRef,
): Promise<void> {
  const open = await findEntries(tx, s, { ...ref, onlyOpen: true });
  const oldest = open.find((entry) => entry.remaining.isPositive());
  await tx.partnerBalance.updateMany({
    where: { dossierId: s.dossierId, partnerId: ref.partnerId, side: ref.side },
    data: { oldestDueDate: oldest ? toDbDate(oldest.dueDate) : null },
  });
}

/** Entries dated from `from` to `to`, with the balance they start from. */
export async function readStatement(
  tx: TenantTx,
  s: LedgerScope,
  ref: PartnerRef,
  period: { readonly from: IsoDate; readonly to: IsoDate },
) {
  const mine = { dossierId: s.dossierId, partnerId: ref.partnerId, side: ref.side };
  const before = await tx.partnerLedgerEntry.aggregate({
    where: { ...mine, entryDate: { lt: toDbDate(period.from) } },
    _sum: { amount: true },
  });
  const rows = await tx.partnerLedgerEntry.findMany({
    where: { ...mine, entryDate: { gte: toDbDate(period.from), lte: toDbDate(period.to) } },
    orderBy: [{ entryDate: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }],
  });
  return {
    opening: D(before._sum.amount ?? '0'),
    entries: rows.map((r) => ({
      id: r.id,
      kind: r.kind as LedgerKind,
      date: fromDbDate(r.entryDate),
      dueDate: fromNullableDate(r.dueDate),
      amount: D(r.amount),
      reference: r.reference,
      label: r.label,
      salesDocumentId: r.salesDocumentId,
      purchaseDocumentId: r.purchaseDocumentId,
      paymentId: r.paymentId,
    })),
  };
}
