import { Prisma, type TenantTx } from '../../platform/database/index.js';
import { AppError, type DossierContext } from '../../platform/kernel/index.js';
import { toDate, toText, yearLabel, yearPeriods, nextYearStart } from './domain/calendar.js';
import { isMatched, isHeading, parentCode, SCF_CHART, accountType } from './domain/chart.js';
import { group } from './domain/trial-balance.js';
import type { ActiveRule, LedgerAccount } from './domain/posting.js';
import { DEFAULT_RULES, JOURNALS, ruleId, RULES, type PostingSource } from './domain/rules.js';

/** What every query needs. Row-level security covers the tenant, never the company. */
export type Company = Pick<DossierContext, 'tenantId' | 'dossierId'>;
const key = ({ tenantId, dossierId }: Company) => ({ tenantId, dossierId });

export function found<T>(row: T | null | undefined): T {
  if (!row) throw new AppError('resource.not_found');
  return row;
}
/** The row was read at another version, or its state changed meanwhile. */
export function changed({ count }: { count: number }): void {
  if (count !== 1) throw new AppError('resource.version_conflict');
}

// Chart, journals, rules --------------------------------------------------------------

const accountFields = {
  id: true,
  code: true,
  nameFr: true,
  nameAr: true,
  isPostable: true,
  archivedAt: true,
} as const;

export const isReady = async (tx: TenantTx, c: Company): Promise<boolean> =>
  (await tx.fiscalYear.findFirst({ where: key(c), select: { id: true } })) !== null;

/** Copies the standard chart, journals and rules into a company that has none. */
export async function seed(tx: TenantTx, c: Company): Promise<number> {
  const ids = new Map<string, string>();
  const codes = new Set(SCF_CHART.map((a) => a.code));
  // Shortest codes first, so the account above always has its id.
  for (const [, level] of group(SCF_CHART, (a) => String(a.code.length)).sort()) {
    const created = await tx.glAccount.createManyAndReturn({
      data: level.map(({ code, fr, ar }) => ({
        ...key(c),
        code,
        nameFr: fr,
        nameAr: ar,
        type: accountType(code),
        parentId: ids.get(parentCode(code, codes) ?? '') ?? null,
        isPostable: !isHeading(code),
        isReconcilable: isMatched(code) && !isHeading(code),
      })),
      select: { id: true, code: true },
    });
    for (const { id, code } of created) ids.set(code, id);
  }
  await tx.journal.createMany({
    data: JOURNALS.map(({ code, kind, fr, ar }) => ({
      ...key(c),
      code,
      kind,
      nameFr: fr,
      nameAr: ar,
    })),
    skipDuplicates: true,
  });
  await addMissingRules(tx, c);
  return (await accountsByCode(tx, c)).size;
}

/**
 * Writes the default rules a company does not have: all of them when its books open, and later
 * the ones a new version of Zaki brought.
 */
export async function addMissingRules(tx: TenantTx, c: Company): Promise<void> {
  const accounts = await accountsByCode(tx, c);
  const journals = new Map((await findJournals(tx, c)).map((j) => [j.code, j.id]));
  await tx.postingRule.createMany({
    data: DEFAULT_RULES.map((rule) => ({
      ...key(c),
      source: rule.source,
      eventKey: rule.key,
      journalId: found(journals.get(rule.journal)),
      debitAccountId: found(accounts.get(rule.debit)).id,
      creditAccountId: found(accounts.get(rule.credit)).id,
    })),
    skipDuplicates: true,
  });
}

export const findAccounts = (tx: TenantTx, c: Company) =>
  tx.glAccount.findMany({ where: key(c), orderBy: { code: 'asc' } });

export const findAccount = async (tx: TenantTx, c: Company, id: string) =>
  found(await tx.glAccount.findFirst({ where: { ...key(c), id } }));

export async function accountsByCode(
  tx: TenantTx,
  c: Company,
): Promise<Map<string, LedgerAccount>> {
  const rows = await tx.glAccount.findMany({ where: key(c), select: accountFields });
  return new Map(rows.map((row) => [row.code, row]));
}

export async function createAccount(
  tx: TenantTx,
  c: Company,
  account: {
    readonly code: string;
    readonly nameFr: string;
    readonly nameAr: string | null;
    readonly isReconcilable: boolean;
    readonly treasuryAccountId?: string;
  },
) {
  const accounts = await accountsByCode(tx, c);
  if (accounts.has(account.code)) throw new AppError('resource.already_exists');
  const above = parentCode(account.code, new Set(accounts.keys()));
  if (!above) {
    throw new AppError('accounting.account_not_usable', { params: { code: account.code } });
  }
  return tx.glAccount.create({
    data: {
      ...key(c),
      ...account,
      type: accountType(account.code),
      parentId: found(accounts.get(above)).id,
    },
  });
}

/** Ids of the accounts that carry a line, a rule or a cashbox. */
export async function usedAccounts(tx: TenantTx, c: Company): Promise<Set<string>> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT a.id FROM gl_accounts a
     WHERE a.tenant_id = ${c.tenantId}::uuid AND a.dossier_id = ${c.dossierId}::uuid
       AND (a.treasury_account_id IS NOT NULL
         OR EXISTS (SELECT 1 FROM journal_entry_lines l WHERE l.tenant_id = a.tenant_id
                     AND l.dossier_id = a.dossier_id AND l.account_id = a.id)
         OR EXISTS (SELECT 1 FROM posting_rules r WHERE r.tenant_id = a.tenant_id
                     AND r.dossier_id = a.dossier_id AND a.id IN (r.debit_account_id, r.credit_account_id)))`;
  return new Set(rows.map((r) => r.id));
}

export const findJournals = (tx: TenantTx, c: Company) =>
  tx.journal.findMany({ where: key(c), orderBy: { code: 'asc' } });

const ruleParts = {
  journal: { select: { code: true } },
  debitAccount: { select: accountFields },
  creditAccount: { select: accountFields },
} as const;
export const findRules = (tx: TenantTx, c: Company) =>
  tx.postingRule.findMany({
    where: { ...key(c), isActive: true },
    include: ruleParts,
    orderBy: [{ source: 'asc' }, { id: 'asc' }],
  });
export const findRule = async (tx: TenantTx, c: Company, id: string) =>
  found(await tx.postingRule.findFirst({ where: { ...key(c), id }, include: ruleParts }));

// Years and periods -------------------------------------------------------------------

export interface PeriodRow {
  readonly id: string;
  readonly fiscalYearId: string;
  readonly periodNo: number;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly status: 'OPEN' | 'CLOSED' | 'LOCKED';
}
export async function findPeriods(tx: TenantTx, c: Company): Promise<PeriodRow[]> {
  const rows = await tx.accountingPeriod.findMany({
    where: key(c),
    orderBy: { startsOn: 'asc' },
    select: {
      id: true,
      fiscalYearId: true,
      periodNo: true,
      startsOn: true,
      endsOn: true,
      status: true,
    },
  });
  return rows.map((p) => ({ ...p, startsOn: toText(p.startsOn), endsOn: toText(p.endsOn) }));
}

export interface YearRow {
  readonly id: string;
  readonly label: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly status: 'OPEN' | 'CLOSED' | 'LOCKED';
}
export async function findYears(tx: TenantTx, c: Company): Promise<YearRow[]> {
  const rows = await tx.fiscalYear.findMany({ where: key(c), orderBy: { startsOn: 'asc' } });
  return rows.map(({ id, label, startsOn, endsOn, status }) => ({
    id,
    label,
    startsOn: toText(startsOn),
    endsOn: toText(endsOn),
    status,
  }));
}
/** The year that covers a date. */
export async function yearOn(tx: TenantTx, c: Company, date: string): Promise<YearRow> {
  const year = (await findYears(tx, c)).find((y) => y.startsOn <= date && date <= y.endsOn);
  if (!year) throw new AppError('accounting.period_missing', { params: { date } });
  return year;
}

/** Creates a year with its twelve months, unless another transaction just did. */
export async function openYear(tx: TenantTx, c: Company, startsOn: string): Promise<string> {
  const periods = yearPeriods(startsOn);
  const label = yearLabel(startsOn);
  await lockCompany(tx, c);
  const existing = await tx.fiscalYear.findFirst({ where: { ...key(c), label } });
  if (existing) return existing.id;
  const { id } = await tx.fiscalYear.create({
    data: {
      ...key(c),
      label,
      startsOn: toDate(startsOn),
      endsOn: toDate(periods[11]?.endsOn ?? startsOn),
    },
  });
  await tx.accountingPeriod.createMany({
    data: periods.map((p) => ({
      ...key(c),
      fiscalYearId: id,
      periodNo: p.periodNo,
      startsOn: toDate(p.startsOn),
      endsOn: toDate(p.endsOn),
    })),
  });
  return id;
}

/**
 * One change of structure at a time in a company: a new year, a new account of a cashbox, a
 * lettrage code. Held until the end of the transaction. Taken after the chain, if both are.
 */
export async function lockCompany(tx: TenantTx, c: Company): Promise<void> {
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${`scf:${c.tenantId}:${c.dossierId}`}, 0))`;
}

export interface Place {
  readonly period: PeriodRow;
  readonly date: string;
  /** The date of the document, when its own month was closed. */
  readonly documentDate: string | null;
}
/**
 * The period that receives an operation. A document that arrives after its month was closed
 * goes to the next open month of the same year and keeps its own date beside it.
 */
export async function placeOperation(tx: TenantTx, c: Company, date: string): Promise<Place> {
  let periods = await findPeriods(tx, c);
  const last = periods.at(-1);
  if (last && date > last.endsOn) {
    const first = periods.find((p) => p.fiscalYearId === last.fiscalYearId);
    const next = nextYearStart(first?.startsOn ?? last.startsOn);
    // Only the year that follows: a mistyped date must not create ten of them.
    if (date < nextYearStart(next)) {
      await openYear(tx, c, next);
      periods = await findPeriods(tx, c);
    }
  }
  const own = periods.find((p) => p.startsOn <= date && date <= p.endsOn);
  if (!own) throw new AppError('accounting.period_missing', { params: { date } });
  if (own.status === 'OPEN') return { period: own, date, documentDate: null };
  const next = periods.find(
    (p) => p.fiscalYearId === own.fiscalYearId && p.startsOn > date && p.status === 'OPEN',
  );
  if (!next) throw new AppError('accounting.period_closed', { params: { date } });
  return { period: next, date: next.startsOn, documentDate: date };
}
/** For an entry typed by a person: the date they chose, or a refusal. */
export async function openPeriodOn(tx: TenantTx, c: Company, date: string): Promise<PeriodRow> {
  const period = (await findPeriods(tx, c)).find((p) => p.startsOn <= date && date <= p.endsOn);
  if (!period) throw new AppError('accounting.period_missing', { params: { date } });
  if (period.status !== 'OPEN') {
    throw new AppError('accounting.period_closed', { params: { date } });
  }
  return period;
}

// Entries -----------------------------------------------------------------------------

export interface EntryHeader {
  readonly journalId: string;
  readonly periodId: string;
  readonly date: string;
  readonly documentDate?: string | null;
  readonly reference: string | null;
  readonly label: string;
  readonly source: PostingSource;
  readonly sourceId?: string | null;
  readonly reversesId?: string | null;
  readonly createdById: string | null;
}
export interface EntryLineInput {
  readonly accountId: string;
  readonly partnerId: string | null;
  readonly label?: string | null;
  readonly debit: string;
  readonly credit: string;
  readonly dueDate: string | null;
}

const dateOrNull = (date: string | null | undefined) => (date ? toDate(date) : null);

/** Always a draft: lines may only be added to a draft, and `postEntry` freezes both. */
export async function createDraft(
  tx: TenantTx,
  c: Company,
  header: EntryHeader,
  lines: readonly EntryLineInput[],
): Promise<string> {
  const { id } = await tx.journalEntry.create({
    data: {
      ...key(c),
      journalId: header.journalId,
      periodId: header.periodId,
      entryDate: toDate(header.date),
      documentDate: dateOrNull(header.documentDate),
      reference: header.reference,
      label: header.label.slice(0, 240),
      source: header.source,
      sourceId: header.sourceId ?? null,
      reversesId: header.reversesId ?? null,
      createdById: header.createdById,
    },
    select: { id: true },
  });
  await insertLines(tx, c, id, lines);
  return id;
}
export async function insertLines(
  tx: TenantTx,
  c: Company,
  entryId: string,
  lines: readonly EntryLineInput[],
): Promise<void> {
  await tx.journalEntryLine.createMany({
    data: lines.map((line, i) => ({
      ...key(c),
      entryId,
      lineNo: i + 1,
      accountId: line.accountId,
      partnerId: line.partnerId,
      label: line.label ?? null,
      debit: line.debit,
      credit: line.credit,
      dueDate: dateOrNull(line.dueDate),
    })),
  });
}

/**
 * Takes the next number of the journal for that month and freezes the entry. The counter row
 * makes simultaneous postings wait, and a rollback gives the number back.
 */
export async function postEntry(
  tx: TenantTx,
  c: Company,
  entry: { readonly id: string; readonly journalId: string; readonly periodId: string },
  now: Date,
): Promise<void> {
  const [counter] = await tx.$queryRaw<{ last_no: bigint }[]>`
    INSERT INTO journal_counters (tenant_id, dossier_id, id, journal_id, period_id, last_no)
    VALUES (${c.tenantId}::uuid, ${c.dossierId}::uuid, uuidv7(), ${entry.journalId}::uuid, ${entry.periodId}::uuid, 1)
    ON CONFLICT (tenant_id, dossier_id, journal_id, period_id)
    DO UPDATE SET last_no = journal_counters.last_no + 1, updated_at = now()
    RETURNING last_no`;
  changed(
    await tx.journalEntry.updateMany({
      where: { ...key(c), id: entry.id, status: 'DRAFT' },
      data: {
        status: 'POSTED',
        entryNo: found(counter).last_no,
        postedAt: now,
        version: { increment: 1 },
      },
    }),
  );
}

const entryParts = {
  journal: { select: { code: true } },
  period: { select: { startsOn: true, status: true } },
  createdBy: { select: { fullName: true } },
  reverses: {
    select: {
      id: true,
      entryNo: true,
      journal: { select: { code: true } },
      period: { select: { startsOn: true } },
    },
  },
  journalEntriesAsReverses: {
    where: { status: 'POSTED' },
    select: {
      id: true,
      entryNo: true,
      journal: { select: { code: true } },
      period: { select: { startsOn: true } },
    },
  },
  journalEntryLines: {
    orderBy: { lineNo: 'asc' },
    include: {
      account: { select: accountFields },
      lettrageLine: { select: { group: { select: { code: true } } } },
    },
  },
} satisfies Prisma.JournalEntryInclude;
export type EntryRow = Prisma.JournalEntryGetPayload<{ include: typeof entryParts }>;

export const findEntry = async (tx: TenantTx, c: Company, id: string): Promise<EntryRow> =>
  found(await tx.journalEntry.findFirst({ where: { ...key(c), id }, include: entryParts }));

export interface EntrySummaryRow {
  readonly id: string;
  readonly journal_code: string;
  readonly status: 'DRAFT' | 'POSTED';
  readonly entry_no: bigint | null;
  readonly period_start: string;
  readonly entry_date: string;
  readonly document_date: string | null;
  readonly reference: string | null;
  readonly label: string;
  readonly source: PostingSource;
  readonly total: string;
}
export interface EntryFilter {
  readonly journalId?: string | undefined;
  readonly status?: 'DRAFT' | 'POSTED' | undefined;
  readonly source?: PostingSource | undefined;
  readonly sourceId?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly q?: string | undefined;
  readonly after?: { readonly date: string; readonly id: string } | undefined;
  readonly limit: number;
}
const when = (condition: unknown, sql: Prisma.Sql) => (condition ? sql : Prisma.empty);

export const listEntries = (
  tx: TenantTx,
  c: Company,
  f: EntryFilter,
): Promise<EntrySummaryRow[]> => tx.$queryRaw`
  SELECT e.id, j.code AS journal_code, e.status::text AS status, e.entry_no,
         p.starts_on::text AS period_start, e.entry_date::text AS entry_date,
         e.document_date::text AS document_date, e.reference, e.label, e.source::text AS source,
         (SELECT coalesce(sum(l.debit), 0)::numeric(18,4)::text FROM journal_entry_lines l
           WHERE l.tenant_id = e.tenant_id AND l.entry_id = e.id) AS total
    FROM journal_entries e
    JOIN journals j ON j.tenant_id = e.tenant_id AND j.id = e.journal_id
    JOIN accounting_periods p ON p.tenant_id = e.tenant_id AND p.id = e.period_id
   WHERE e.tenant_id = ${c.tenantId}::uuid AND e.dossier_id = ${c.dossierId}::uuid
     ${when(f.journalId, Prisma.sql`AND e.journal_id = ${f.journalId}::uuid`)}
     ${when(f.status, Prisma.sql`AND e.status = ${f.status}::journal_entry_status`)}
     ${when(f.source, Prisma.sql`AND e.source = ${f.source}::posting_source`)}
     ${when(f.sourceId, Prisma.sql`AND e.source_id = ${f.sourceId}::uuid`)}
     ${when(f.from, Prisma.sql`AND e.entry_date >= ${f.from}::date`)}
     ${when(f.to, Prisma.sql`AND e.entry_date <= ${f.to}::date`)}
     ${when(f.q, Prisma.sql`AND (strpos(lower(e.label), lower(${f.q})) > 0 OR strpos(lower(coalesce(e.reference, '')), lower(${f.q})) > 0)`)}
     ${f.after ? Prisma.sql`AND (e.entry_date, e.id) < (${f.after.date}::date, ${f.after.id}::uuid)` : Prisma.empty}
   ORDER BY e.entry_date DESC, e.id DESC
   LIMIT ${f.limit}`;

// What the automatic posting needs, read once for a batch -------------------------------

export interface Book {
  readonly byCode: ReadonlyMap<string, LedgerAccount>;
  readonly rules: ReadonlyMap<string, ActiveRule>;
  readonly journals: ReadonlyMap<string, string>;
  /** Ledger account of each cashbox and bank account, by treasury account id. */
  readonly treasury: Map<string, LedgerAccount>;
}
export async function loadBook(tx: TenantTx, c: Company): Promise<Book> {
  const accounts = await tx.glAccount.findMany({
    where: key(c),
    select: { ...accountFields, treasuryAccountId: true },
  });
  const byCode = new Map(accounts.map((a) => [a.code, a]));
  // Rules that came with a newer version apply at once. Reading them never writes, because
  // support may look at a company with a role that cannot.
  const rules = new Map<string, ActiveRule>();
  for (const [id, { debit, credit }] of RULES) {
    const [from, to] = [byCode.get(debit), byCode.get(credit)];
    if (from && to) rules.set(id, { debit: from, credit: to });
  }
  const own = await tx.postingRule.findMany({ where: key(c), include: ruleParts });
  for (const r of own) {
    const id = ruleId(r.source, r.eventKey);
    if (r.isActive) rules.set(id, { debit: r.debitAccount, credit: r.creditAccount });
    else rules.delete(id);
  }
  return {
    byCode,
    rules,
    journals: new Map((await findJournals(tx, c)).map((j) => [j.code, j.id])),
    treasury: new Map(
      accounts.flatMap((a) => (a.treasuryAccountId ? [[a.treasuryAccountId, a]] : [])),
    ),
  };
}

/** A cashbox or an active rule still sends entries here, or its balance is not zero. */
export async function accountIsNeeded(tx: TenantTx, c: Company, id: string): Promise<boolean> {
  const [row] = await tx.$queryRaw<{ needed: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM gl_accounts a WHERE a.tenant_id = ${c.tenantId}::uuid AND a.id = ${id}::uuid
                    AND a.treasury_account_id IS NOT NULL)
        OR EXISTS (SELECT 1 FROM posting_rules r WHERE r.tenant_id = ${c.tenantId}::uuid AND r.is_active
                    AND ${id}::uuid IN (r.debit_account_id, r.credit_account_id))
        OR (SELECT coalesce(sum(l.debit - l.credit), 0) <> 0 FROM journal_entry_lines l
             WHERE l.tenant_id = ${c.tenantId}::uuid AND l.account_id = ${id}::uuid) AS needed`;
  return row?.needed ?? false;
}
