import {
  computeG50,
  toAmount,
  type G50Entry,
  type G50Line,
  type G50Totals,
  type TaxEntryKind,
} from '@zaki/fiscal-engine';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import { fiscalDateOf } from '../../../platform/kernel/index.js';
import { addMonths, fromDbDate, monthOf, toDbDate, type MonthStart } from '../domain/dates.js';
import type { NonDeductibleReason } from '../domain/tax-point.js';

/**
 * How many documents appear in the same mix of groups, by number of the mix. One invoice with
 * two rates is in two groups, so adding up the documents of each group would count it twice.
 */
type DocumentMixes = readonly (readonly [mix: number, documents: number])[];

/** The entries of one month that share everything the return looks at, added up. */
export interface EntryGroup extends G50Entry {
  readonly month: MonthStart;
  readonly reason: NonDeductibleReason | null;
  /** An avoir, or an entry that undoes another. */
  readonly isNegative: boolean;
  readonly documents: DocumentMixes;
}

interface GroupRow {
  readonly month: Date;
  readonly kind: TaxEntryKind;
  readonly rate: Prisma.Decimal | null;
  readonly is_late: boolean;
  readonly is_deductible: boolean;
  readonly is_capital: boolean;
  readonly reason: NonDeductibleReason | null;
  readonly is_negative: boolean;
  readonly base: Prisma.Decimal;
  readonly amount: Prisma.Decimal;
  readonly documents: DocumentMixes;
}

/** Documents, once each, however many of these groups they appear in. */
export const countDocuments = (groups: readonly EntryGroup[]): number =>
  [...new Map(groups.flatMap((g) => g.documents)).values()].reduce((n, count) => n + count, 0);

/**
 * Adds the entries up in the database, because a month may hold tens of thousands. The
 * prorata is applied to each entry and rounded to 2 decimals first, as `countedAmount` does.
 */
export async function entryGroups(
  tx: TenantTx,
  dossierId: string,
  from: MonthStart,
  to: MonthStart,
): Promise<EntryGroup[]> {
  const rows = await tx.$queryRaw<GroupRow[]>`
    WITH entries AS (
      SELECT source_id, base_ht, tax_amount, prorata_rate,
             declared_period AS month, kind::text AS kind, rate, is_late, is_deductible,
             is_capital_good AS is_capital, non_deductible_reason::text AS reason,
             (base_ht < 0 OR tax_amount < 0) AS is_negative
        FROM tax_entries
       WHERE dossier_id = ${dossierId}::uuid
         AND declared_period BETWEEN ${toDbDate(from)}::date AND ${toDbDate(to)}::date
    ), numbered AS (
      SELECT *, dense_rank() OVER (ORDER BY month, kind, rate, is_late, is_deductible,
                                            is_capital, reason, is_negative) AS group_no
        FROM entries
    ), mixes AS (
      SELECT group_nos, count(*)::int AS documents, row_number() OVER ()::int AS mix
        FROM (SELECT array_agg(DISTINCT group_no) AS group_nos FROM numbered GROUP BY source_id)
       GROUP BY group_nos
    ), counted AS (
      SELECT group_no, jsonb_agg(jsonb_build_array(mix, documents)) AS documents
        FROM mixes, unnest(group_nos) AS group_no
       GROUP BY group_no
    )
    SELECT month, kind, rate, is_late, is_deductible, is_capital, reason, is_negative,
           sum(base_ht) AS base,
           sum(CASE WHEN kind = 'TVA_DEDUCTIBLE' AND is_deductible AND prorata_rate IS NOT NULL
                    THEN round(tax_amount * prorata_rate / 100, 2) ELSE tax_amount END) AS amount,
           counted.documents
      FROM numbered JOIN counted USING (group_no)
     GROUP BY group_no, month, kind, rate, is_late, is_deductible, is_capital, reason,
              is_negative, counted.documents
     ORDER BY group_no`;
  return rows.map((r) => ({
    month: fromDbDate(r.month),
    kind: r.kind,
    rate: r.rate?.toFixed(4) ?? null,
    isLate: r.is_late,
    isDeductible: r.is_deductible,
    isCapitalGood: r.is_capital,
    reason: r.reason,
    isNegative: r.is_negative,
    base: r.base.toFixed(4),
    amount: r.amount.toFixed(4),
    documents: r.documents,
    // Already applied.
    prorata: null,
  }));
}

const withLines = { g50FilingLines: true } satisfies Prisma.G50FilingInclude;
export type Filing = Prisma.G50FilingGetPayload<{ include: typeof withLines }>;

export interface MonthFigures {
  readonly month: MonthStart;
  /** The latest return, if somebody saved one. */
  readonly filing: Filing | null;
  readonly groups: readonly EntryGroup[];
  /** From the entries as they are now, or as filed. */
  readonly totals: { readonly [K in Exclude<keyof G50Totals, 'refused'>]: string };
  readonly computed: { readonly lines: readonly G50Line[]; readonly totals: G50Totals };
  /** Nothing before this month, so its opening credit has to be typed. */
  readonly isFirst: boolean;
  /** What the month before carries forward. Null for the first month. */
  readonly expectedCredit: string | null;
}

const totalsOf = (t: G50Totals): MonthFigures['totals'] => ({
  turnover: toAmount(t.turnover),
  turnoverExempt: toAmount(t.turnoverExempt),
  collected: toAmount(t.collected),
  regularisation: toAmount(t.regularisation),
  deductible: toAmount(t.deductible),
  deductibleLate: toAmount(t.deductibleLate),
  creditBroughtForward: toAmount(t.creditBroughtForward),
  creditCarriedForward: toAmount(t.creditCarriedForward),
  tvaDue: toAmount(t.tvaDue),
  stampDuty: toAmount(t.stampDuty),
  irg: toAmount(t.irg),
  other: toAmount(t.other),
  toPay: toAmount(t.toPay),
});

export const storedTotals = (f: Prisma.G50FilingGetPayload<object>): MonthFigures['totals'] => ({
  turnover: f.turnoverHt.toFixed(4),
  turnoverExempt: f.turnoverExempt.toFixed(4),
  collected: f.tvaCollected.toFixed(4),
  regularisation: f.tvaRegularisation.toFixed(4),
  deductible: f.tvaDeductible.toFixed(4),
  deductibleLate: f.tvaDeductibleLate.toFixed(4),
  creditBroughtForward: f.creditBroughtForward.toFixed(4),
  creditCarriedForward: f.creditCarriedForward.toFixed(4),
  tvaDue: f.tvaPayable.toFixed(4),
  stampDuty: f.stampDuty.toFixed(4),
  irg: f.irgSalaries.toFixed(4),
  other: f.otherPayable.toFixed(4),
  toPay: f.totalPayable.toFixed(4),
});

/** The first month Zaki can speak about: the first entry or return, or the company's arrival. */
export async function firstMonth(tx: TenantTx, dossierId: string): Promise<MonthStart> {
  const [entry, filing, dossier] = [
    await tx.taxEntry.aggregate({ where: { dossierId }, _min: { declaredPeriod: true } }),
    await tx.g50Filing.aggregate({ where: { dossierId }, _min: { period: true } }),
    await tx.dossier.findFirstOrThrow({ where: { id: dossierId }, select: { createdAt: true } }),
  ];
  return [entry._min.declaredPeriod, filing._min.period]
    .filter((date) => date !== null)
    .map(fromDbDate)
    .concat(fiscalDateOf(dossier.createdAt))
    .map(monthOf)
    .reduce((a, b) => (a < b ? a : b));
}

/**
 * The returns from one month to another. A credit runs from month to month, so the walk starts
 * at the last filed return before `from`, or at the first month. Filed months keep the figures
 * they were filed with; the others follow the entries.
 */
export async function monthFigures(
  tx: TenantTx,
  dossierId: string,
  from: MonthStart,
  to: MonthStart,
): Promise<MonthFigures[]> {
  const latest = await tx.g50Filing.findMany({
    where: { dossierId, period: { lte: toDbDate(to) } },
    orderBy: [{ period: 'asc' }, { revision: 'desc' }],
    distinct: ['period'],
    include: withLines,
  });
  const filings = new Map(latest.map((f) => [fromDbDate(f.period), f]));
  const filedBefore = [...filings].filter(([m, f]) => m < from && f.status === 'FILED').at(-1)?.[0];
  const first = await firstMonth(tx, dossierId);
  const start = filedBefore ?? (first < from ? first : from);
  const groups = Map.groupBy(await entryGroups(tx, dossierId, start, to), (g) => g.month);

  const out: MonthFigures[] = [];
  let credit: string | null = null;
  // Until something was recorded or filed, the credit is what the company brings along.
  let somethingBefore = filedBefore !== undefined;
  for (let month = start; month <= to; month = addMonths(month, 1)) {
    const filing = filings.get(month) ?? null;
    const isFirst = !somethingBefore;
    const typed = isFirst && filing ? filing.creditBroughtForward.toFixed(4) : null;
    const entries = groups.get(month) ?? [];
    const computed = computeG50({
      entries,
      creditBroughtForward: typed ?? credit ?? '0',
      other: filing?.otherPayable.toFixed(4) ?? '0',
    });
    const totals = filing?.status === 'FILED' ? storedTotals(filing) : totalsOf(computed.totals);
    out.push({
      month,
      filing,
      groups: entries,
      totals,
      computed,
      isFirst,
      expectedCredit: isFirst ? null : credit,
    });
    credit = totals.creditCarriedForward;
    somethingBefore ||= entries.length > 0 || filing?.status === 'FILED';
  }
  return out.filter((m) => m.month >= from);
}
