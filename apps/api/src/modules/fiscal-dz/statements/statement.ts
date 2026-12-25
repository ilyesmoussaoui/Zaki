import { api } from '@zaki/contracts';
import { D, ruleset as read, sum, toAmount, type LegalRuleset } from '@zaki/fiscal-engine';
import { z } from 'zod';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  inDossier,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { nextOpenDay } from '../domain/calendar.js';
import { fromDbDate, lastDayOf, type IsoDate } from '../domain/dates.js';
import type { Issue, StatementKind } from '../domain/statement-checks.js';
import { dueDate as g50DueDate } from '../g50/detail.js';
import { firstMonth, monthFigures } from '../g50/figures.js';
import type { DeclarationCheck, Deps } from '../ports.js';
import { rulesetById, rulesetOn } from '../rulesets.js';
import { liveRows, type CheckedRow } from './rows.js';

/** Which statement: `month` is 0 for the annual one, as in the database. */
export interface Target {
  readonly kind: StatementKind;
  readonly year: number;
  readonly month: number;
}
export const annual = (year: number): Target => ({
  kind: 'CLIENT_ANNUAL_ETAT_104',
  year,
  month: 0,
});
export const monthly = (kind: 'CLIENT_MONTHLY' | 'SUPPLIER_MONTHLY', month: string): Target => ({
  kind,
  year: +month.slice(0, 4),
  month: +month.slice(5),
});

export function daysOf({ year, month }: Target): { from: IsoDate; to: IsoDate } {
  if (month === 0) return { from: `${year}-01-01`, to: `${year}-12-31` };
  const from = `${year}-${String(month).padStart(2, '0')}-01`;
  return { from, to: lastDayOf(from) };
}

export interface Reconciliation {
  readonly statementTva: string;
  readonly outsideTva: string;
  readonly g50Tva: string;
  readonly otherYearsTva: string;
  readonly gap: string;
}
export type StoredStatement = Prisma.TaxStatementGetPayload<object>;
export interface Statement {
  readonly target: Target;
  readonly from: IsoDate;
  readonly to: IsoDate;
  readonly row: StoredStatement | null;
  readonly ruleset: LegalRuleset;
  readonly rows: readonly CheckedRow[];
  readonly totalHt: string;
  readonly totalTva: string;
  readonly reconciliation: Reconciliation;
  readonly checks: readonly DeclarationCheck[];
}

const check = (
  code: DeclarationCheck['code'],
  severity: DeclarationCheck['severity'],
  count = 1,
  params: DeclarationCheck['params'] = {},
): DeclarationCheck => ({ code, severity, count, params });

const collected = async (tx: TenantTx, where: Prisma.TaxEntryWhereInput) => {
  const found = await tx.taxEntry.aggregate({
    where: { ...where, kind: 'TVA_COLLECTED' },
    _sum: { taxAmount: true },
  });
  return found._sum.taxAmount?.toFixed(4) ?? '0';
};

/**
 * Compares the statement with the G50s of the same year. Both come from the same entries, so
 * a gap means that a filed return says something else than the entries do.
 */
async function reconcile(
  tx: TenantTx,
  dossierId: string,
  year: number,
  statementTva: string,
  today: IsoDate,
): Promise<{ figures: Reconciliation; monthsNotFiled: number }> {
  const inYear = { gte: new Date(Date.UTC(year, 0, 1)), lt: new Date(Date.UTC(year + 1, 0, 1)) };
  const outsideTva = await collected(tx, {
    dossierId,
    isWholesale: false,
    taxPointDate: inYear,
  });
  const declaredLater = await collected(tx, {
    dossierId,
    taxPointDate: inYear,
    NOT: { declaredPeriod: inYear },
  });
  const fromOtherYears = await collected(tx, {
    dossierId,
    declaredPeriod: inYear,
    NOT: { taxPointDate: inYear },
  });
  const first = await firstMonth(tx, dossierId);
  const current = `${today.slice(0, 7)}-01`;
  const from = first > `${year}-01-01` ? first : `${year}-01-01`;
  const to = current < `${year}-12-01` ? current : `${year}-12-01`;
  const months = from > to ? [] : await monthFigures(tx, dossierId, from, to);
  const g50Tva = sum(months.map((m) => m.totals.collected));
  const otherYears = D(declaredLater).minus(fromOtherYears);
  return {
    figures: {
      statementTva: toAmount(statementTva),
      outsideTva: toAmount(outsideTva),
      g50Tva: toAmount(g50Tva),
      otherYearsTva: toAmount(otherYears),
      gap: toAmount(D(statementTva).plus(outsideTva).minus(otherYears).minus(g50Tva)),
    },
    monthsNotFiled: months.filter((m) => m.filing?.status !== 'FILED' && m.month < current).length,
  };
}

/** How many rows have each issue, the blocking ones first. */
function issueChecks(rows: readonly CheckedRow[]): DeclarationCheck[] {
  const byCode = Map.groupBy(
    rows.flatMap((r) => r.issues),
    (issue) => issue.code,
  );
  return [...byCode]
    .flatMap(([code, [first, ...others]]) =>
      first ? [check(code, first.severity, others.length + 1)] : [],
    )
    .sort((a, b) => (a.severity < b.severity ? -1 : a.severity > b.severity ? 1 : 0));
}

const NOTHING_TO_COMPARE = {
  outsideTva: '0.0000',
  g50Tva: '0.0000',
  otherYearsTva: '0.0000',
  gap: '0.0000',
};

const latestRow = (tx: TenantTx, dossierId: string, t: Target) =>
  tx.taxStatement.findFirst({
    where: { dossierId, kind: t.kind, year: t.year, month: t.month },
    orderBy: { revision: 'desc' },
  });

const storedIssues = z.array(
  z.object({ code: api.declarationCheck.shape.code, severity: z.enum(['BLOCKER', 'WARNING']) }),
);

async function storedRows(tx: TenantTx, statementId: string): Promise<CheckedRow[]> {
  const lines = await tx.taxStatementLine.findMany({
    where: { statementId },
    orderBy: { lineNo: 'asc' },
  });
  return lines.map((l) => ({
    lineNo: l.lineNo,
    partnerId: l.partnerId,
    name: l.partnerName,
    nif: l.nif,
    rc: l.rc,
    ai: l.ai,
    address: l.address,
    dgiRegistrationNo: l.dgiRegistrationNo,
    documentNumber: l.documentNumber,
    documentDate: l.documentDate && fromDbDate(l.documentDate),
    ht: l.amountHt.toFixed(4),
    tva: l.amountTva.toFixed(4),
    issues: storedIssues.parse(l.issues) satisfies Issue[],
  }));
}

/** The statement as filed, or as the entries tell it while nobody filed it. */
export async function statementOf(
  deps: Deps,
  tx: TenantTx,
  ctx: TenantContext,
  target: Target,
): Promise<Statement> {
  const { tenantId, dossierId } = inDossier(ctx);
  const { from, to } = daysOf(target);
  if (from > ctx.fiscalDate) throw new AppError('resource.not_found');
  const isAnnual = target.month === 0;
  const row = await latestRow(tx, dossierId, target);
  const live = await liveRows(tx, target.kind, { dossierId, from, to, now: ctx.now }, deps.clients);
  const liveHt = toAmount(sum(live.map((r) => r.ht)));
  const liveTva = toAmount(sum(live.map((r) => r.tva)));

  if (row?.status === 'FILED') {
    const [totalHt, totalTva] = [row.totalHt.toFixed(4), row.totalTva.toFixed(4)];
    const statement = await storedRows(tx, row.id);
    const moved = totalHt !== liveHt || totalTva !== liveTva;
    const g50Tva = row.g50TvaTotal.toFixed(4);
    const outsideTva = row.outsideStatementTva.toFixed(4);
    const gap = row.reconciliationGap.toFixed(4);
    return {
      target,
      from,
      to,
      row,
      ruleset: await rulesetById(tx, row.rulesetId),
      rows: statement,
      totalHt,
      totalTva,
      reconciliation: {
        statementTva: totalTva,
        outsideTva,
        g50Tva,
        // The database keeps the four other figures, and this one follows from them.
        otherYearsTva: isAnnual
          ? toAmount(D(totalTva).plus(outsideTva).minus(g50Tva).minus(gap))
          : '0.0000',
        gap,
      },
      checks: moved
        ? [check('FIGURES_CHANGED', 'WARNING', 1, { filed: totalTva, now: liveTva })]
        : [],
    };
  }

  const checks: DeclarationCheck[] = [];
  if (ctx.fiscalDate <= to)
    checks.push(check(isAnnual ? 'YEAR_NOT_OVER' : 'MONTH_NOT_OVER', 'BLOCKER'));
  checks.push(...issueChecks(live));
  const scope = { tenantId, dossierId, from, to, now: ctx.now };
  for (const probe of deps.probes) {
    for (const c of await probe(tx, scope)) {
      if (c.code === 'UNINVOICED_DELIVERIES') checks.push(c);
      // Only the annual statement can wait for a repair: its deadline is months away.
      if (c.code.startsWith('CHAIN_')) {
        checks.push(isAnnual || c.severity === 'OK' ? c : { ...c, severity: 'WARNING' });
      }
    }
  }
  let reconciliation: Reconciliation = { ...NOTHING_TO_COMPARE, statementTva: liveTva };
  if (isAnnual) {
    const compared = await reconcile(tx, dossierId, target.year, liveTva, ctx.fiscalDate);
    reconciliation = compared.figures;
    if (compared.monthsNotFiled > 0) {
      checks.push(check('G50_NOT_FILED', 'WARNING', compared.monthsNotFiled));
    }
    if (!D(reconciliation.gap).isZero()) {
      checks.push(check('RECONCILIATION_GAP', 'WARNING', 1, { gap: reconciliation.gap }));
    }
  }
  return {
    target,
    from,
    to,
    row,
    ruleset: await rulesetOn(tx, to),
    rows: live,
    totalHt: liveHt,
    totalTva: liveTva,
    reconciliation,
    checks,
  };
}

function dueDate(s: Statement): IsoDate | null {
  switch (s.target.kind) {
    case 'CLIENT_ANNUAL_ETAT_104': {
      const day = read.parameter(s.ruleset, 'annual_return_due')?.valueText;
      return day ? nextOpenDay(`${s.target.year + 1}-${day}`) : null;
    }
    // Goes with the G50.
    case 'SUPPLIER_MONTHLY':
      return g50DueDate(s.ruleset, s.from);
    // The bill does not say. fiscal-dz.md, section 9.4.
    case 'CLIENT_MONTHLY':
      return null;
  }
}

const has = (row: CheckedRow, severity: Issue['severity']) =>
  row.issues.some((issue) => issue.severity === severity);
const needsCorrection = (row: CheckedRow) => has(row, 'BLOCKER');
const needsCheck = (row: CheckedRow) => !needsCorrection(row) && has(row, 'WARNING');

const summaryOf = (s: Statement) => ({
  status: s.row?.status ?? ('OPEN' as const),
  revision: s.row?.revision ?? 0,
  dueDate: dueDate(s),
  rows: s.rows.length,
  toCorrect: s.rows.filter(needsCorrection).length,
  toCheck: s.rows.filter(needsCheck).length,
  totalHt: s.totalHt,
  totalTva: s.totalTva,
  checks: [...s.checks],
  filedOn: s.row?.filedOn ? fromDbDate(s.row.filedOn) : null,
  reference: s.row?.filingReference ?? null,
});

const reading = <T>(deps: Deps, ctx: TenantContext, t: Target, as: (s: Statement) => T) =>
  deps.db.withTenant(ctx, async (tx) => as(await statementOf(deps, tx, ctx, t)));

export const readAnnual = (deps: Deps, ctx: TenantContext, year: number) =>
  reading(deps, ctx, annual(year), (s) => ({
    ...summaryOf(s),
    year,
    reconciliation: s.reconciliation,
  }));

export const readMonthly = (deps: Deps, ctx: TenantContext, target: Target) =>
  reading(deps, ctx, target, (s) => ({
    ...summaryOf(s),
    month: s.from.slice(0, 7),
    isRequired:
      target.kind === 'SUPPLIER_MONTHLY' ||
      read.text(s.ruleset, 'client_statement_monthly') === 'true',
  }));

type RowsQuery = z.output<typeof api.etat104.rows.query>;
const FILTERS = { ALL: () => true, TO_CORRECT: needsCorrection, TO_CHECK: needsCheck };

/** Page by page, although the checks need all rows at once. */
export const readRows = (deps: Deps, ctx: TenantContext, target: Target, query: RowsQuery) =>
  reading(deps, ctx, target, (s) => {
    const after = query.cursor ? decodeCursor(z.int(), query.cursor) : 0;
    const wanted = query.q?.toLocaleLowerCase('fr') ?? '';
    const found = s.rows.filter(
      (r) =>
        r.lineNo > after &&
        FILTERS[query.filter](r) &&
        [r.name, r.nif, r.rc, r.documentNumber].some((v) =>
          v?.toLocaleLowerCase('fr').includes(wanted),
        ),
    );
    const items = found.slice(0, query.limit).map((r) => ({ ...r, issues: [...r.issues] }));
    const last = items.at(-1);
    return {
      items,
      nextCursor: found.length > query.limit && last ? encodeCursor(last.lineNo) : null,
    };
  });
