import type { api } from '@zaki/contracts';
import { D, sum, toAmount, ZERO, type Decimal } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import type { DossierContext } from '../../../platform/kernel/index.js';
import { familyTree } from '../../catalog-colisage/index.js';
import { commissionFigures, type CommissionFigures } from '../../sales-wholesale/index.js';
import { firstDay, lastDay, monthOf, monthsBefore, type Month } from '../domain/month.js';
import type { LadderResult, Terms } from '../domain/scale.js';
import {
  carriedOut,
  computeMonth,
  payableOf,
  totalOf,
  type Result,
  type Totals,
} from '../domain/statement.js';
import type { CommissionDeps } from '../ports.js';
import { dec, isoDate } from '../repository/convert.js';
import {
  familyRef,
  findAssignments,
  findPlans,
  termsOf,
  type AssignmentRow,
  type Families,
  type PlanRow,
} from '../repository/plans.js';
import {
  breakdown,
  findAccruals,
  findStatements,
  type Breakdown,
  type StatementRow,
  type StoredAccrual,
} from '../repository/statements.js';
import { collect, type PendingLine } from './collect.js';

export type RowView = z.input<typeof api.commissionRow>;
export type DetailView = z.input<typeof api.commissionDetail>;

interface Rep {
  readonly id: string;
  readonly code: string;
  readonly fullName: string;
  readonly employeeId: string | null;
  readonly userId: string | null;
}
type Plan = Pick<PlanRow, 'id' | 'code' | 'name'>;

/** One rep on one plan, in a month that is still moving. */
export interface OpenMonth {
  readonly rep: Rep;
  readonly plan: Plan;
  readonly terms: Terms;
  readonly termsOf: (month: Month) => Terms;
  readonly rows: readonly StoredAccrual[];
  readonly pending: readonly PendingLine[];
  readonly result: Result;
  readonly carriedIn: Decimal;
  readonly target: Decimal | null;
  readonly blockedBy: Month | null;
}
export interface MonthBook {
  readonly month: Month;
  readonly open: readonly OpenMonth[];
  readonly validated: readonly StatementRow[];
  readonly families: Families;
  readonly documents: ReadonlyMap<string, CommissionFigures>;
  /** Payments that treasury undid: the statement they paid is owed again. */
  readonly undone: ReadonlySet<string>;
}

const pairKey = (p: { readonly salesRepId: string; readonly planId: string }) =>
  `${p.salesRepId} ${p.planId}`;
const statementMonth = (s: StatementRow): Month => monthOf(isoDate(s.periodStart));

/** The month as it is now: validated lines as they were written, the others worked out. */
export async function readMonth(
  deps: Pick<CommissionDeps, 'partners' | 'collections'>,
  tx: TenantTx,
  ctx: DossierContext,
  month: Month,
  only: { readonly salesRepId?: string } = {},
): Promise<MonthBook> {
  const statements = await findStatements(tx, ctx, only);
  const history = Map.groupBy(statements, pairKey);
  const plans = new Map((await findPlans(tx, ctx)).map((p) => [p.id, p]));
  const families = await familyTree(tx);
  const since = firstDay(monthsBefore(month, 12));
  const assignments = await findAssignments(
    tx,
    ctx,
    { from: since, to: lastDay(month) },
    only.salesRepId,
  );
  const memory = new Map([...history].map(([key, list]) => [key, termsMemory(list)]));
  const termsFor = (salesRepId: string, planId: string, m: Month): Terms => {
    const kept = memory.get(pairKey({ salesRepId, planId }))?.get(m);
    const plan = plans.get(planId);
    if (kept) return kept;
    if (!plan) throw new Error(`Commission plan ${planId} is gone`);
    return termsOf(plan);
  };
  const { rows, pending, documents } = await collect(deps, tx, ctx, {
    month,
    assignments,
    termsFor,
    families,
  });

  const rowsOf = Map.groupBy(rows, pairKey);
  const pendingOf = Map.groupBy(pending, pairKey);
  const current = assignments.filter((a) => !a.validTo || isoDate(a.validTo) >= firstDay(month));
  const pairs = new Map(
    [...current, ...rows, ...statements.filter(owesAfter)].map((p) => [
      pairKey(p),
      { salesRepId: p.salesRepId, planId: p.planId },
    ]),
  );
  const reps = await findReps(
    tx,
    ctx,
    [...pairs.values()].map((p) => p.salesRepId),
  );

  const open: OpenMonth[] = [];
  for (const [key, { salesRepId, planId }] of pairs) {
    const rep = reps.get(salesRepId);
    const plan = plans.get(planId);
    const past = history.get(key) ?? [];
    const last = past.at(-1);
    // A month that is validated, or that a later one has overtaken, does not move any more.
    if (!rep || !plan || (last && statementMonth(last) >= month)) continue;
    if (only.salesRepId && salesRepId !== only.salesRepId) continue;
    const mine = rowsOf.get(key) ?? [];
    const lastMonth = last ? statementMonth(last) : null;
    const waiting = mine
      .map((r) => monthOf(r.collectedOn))
      .filter((m) => m < month && (lastMonth === null || m > lastMonth))
      .sort();
    const counted = mine.filter((r) => !waiting.includes(monthOf(r.collectedOn)));
    const earlier = [...new Set(counted.map((r) => monthOf(r.collectedOn)))].filter(
      (m) => m !== month,
    );
    const settled = Map.groupBy(await settledRows(tx, ctx, { salesRepId, planId }, earlier), (r) =>
      monthOf(r.collectedOn),
    );
    const terms = (m: Month) => termsFor(salesRepId, planId, m);
    open.push({
      rep,
      plan,
      terms: terms(month),
      termsOf: terms,
      rows: counted,
      pending: pendingOf.get(key) ?? [],
      result: computeMonth({
        month,
        rows: counted,
        termsOf: terms,
        settled: (m) => settled.get(m) ?? [],
      }),
      carriedIn: last && waiting.length === 0 ? carriedOut(statementTotal(last)) : ZERO,
      target: targetOf(current, salesRepId, planId),
      blockedBy: waiting[0] ?? null,
    });
  }
  open.sort((a, b) => a.rep.fullName.localeCompare(b.rep.fullName, 'fr'));

  const validated = statements.filter((s) => statementMonth(s) === month);
  return {
    month,
    open,
    validated,
    families,
    documents,
    undone: await deps.collections.reversedPayments(
      tx,
      ctx,
      validated.flatMap((s) => s.paymentId ?? []),
    ),
  };
}

/** Terms already used for each month, whether it had its own statement or changed later. */
function termsMemory(statements: readonly StatementRow[]): Map<Month, Terms> {
  const kept = new Map<Month, Terms>();
  for (const s of statements) {
    const written = breakdown.parse(s.breakdown);
    kept.set(statementMonth(s), written.terms);
    for (const a of written.adjustments) if (!kept.has(a.month)) kept.set(a.month, a.terms);
  }
  return kept;
}

async function settledRows(
  tx: TenantTx,
  ctx: DossierContext,
  pair: { readonly salesRepId: string; readonly planId: string },
  months: readonly Month[],
): Promise<StoredAccrual[]> {
  if (months.length === 0) return [];
  return findAccruals(tx, ctx, {
    ...pair,
    OR: months.map((m) => ({
      collectedOn: {
        gte: new Date(`${firstDay(m)}T00:00:00.000Z`),
        lte: new Date(`${lastDay(m)}T00:00:00.000Z`),
      },
    })),
  });
}

async function findReps(
  tx: TenantTx,
  { dossierId }: DossierContext,
  ids: readonly string[],
): Promise<Map<string, Rep>> {
  const rows = await tx.salesRep.findMany({
    where: { dossierId, id: { in: [...new Set(ids)] } },
    select: { id: true, code: true, fullName: true, employeeId: true, userId: true },
  });
  return new Map(rows.map((r) => [r.id, r]));
}

function targetOf(
  assignments: readonly AssignmentRow[],
  salesRepId: string,
  planId: string,
): Decimal | null {
  const last = assignments.filter((a) => a.salesRepId === salesRepId && a.planId === planId).at(-1);
  return last?.monthlyTarget ? dec(last.monthlyTarget) : null;
}

export const statementTotals = (s: StatementRow): Totals => ({
  commission: dec(s.commissionAmount),
  adjustment: dec(s.adjustmentAmount),
  correction: dec(s.correctionAmount),
  carriedIn: dec(s.carriedIn),
});
export const statementTotal = (s: StatementRow): Decimal => totalOf(statementTotals(s));
const owesAfter = (s: StatementRow) => statementTotal(s).isNegative();

export const openTotals = (o: OpenMonth): Totals => ({
  commission: o.result.commission,
  adjustment: o.result.adjustment,
  correction: ZERO,
  carriedIn: o.carriedIn,
});

const amounts = (t: Totals) => {
  const total = totalOf(t);
  return {
    commission: toAmount(t.commission),
    adjustment: toAmount(t.adjustment),
    correction: toAmount(t.correction),
    carriedIn: toAmount(t.carriedIn),
    total: toAmount(total),
    payable: toAmount(payableOf(total)),
  };
};

const repRef = ({ id, code, fullName }: Rep) => ({ id, code, fullName });

export const openRow = (o: OpenMonth): RowView => ({
  rep: repRef(o.rep),
  plan: { id: o.plan.id, code: o.plan.code, name: o.plan.name },
  state: 'OPEN',
  statementId: null,
  collected: toAmount(o.result.collected),
  base: toAmount(o.result.base),
  ...amounts(openTotals(o)),
  target: o.target && toAmount(o.target),
  waiting: toAmount(heldChecks(o.pending)),
  blockedBy: o.blockedBy,
});
const heldChecks = (pending: readonly PendingLine[]) =>
  sum(pending.filter((p) => p.reason === 'CHECK_NOT_CASHED').map((p) => p.amount));

export function isPaid(s: StatementRow, undone: ReadonlySet<string>): boolean {
  return s.payrollRunId !== null || (s.paymentId !== null && !undone.has(s.paymentId));
}
export function validatedRow(s: StatementRow, undone: ReadonlySet<string>): RowView {
  const owed = statementTotal(s).gt(ZERO);
  return {
    rep: repRef(s.salesRep),
    plan: s.plan,
    state: !owed ? 'NOTHING_DUE' : isPaid(s, undone) ? 'PAID' : 'TO_PAY',
    statementId: s.id,
    collected: toAmount(dec(s.collectedAmount)),
    base: toAmount(dec(s.collectedBase)),
    ...amounts(statementTotals(s)),
    target: s.target && toAmount(dec(s.target)),
    waiting: toAmount(ZERO),
    blockedBy: null,
  };
}

export const ladderText = (results: readonly LadderResult[]): Breakdown['ladders'] =>
  results.map((r) => ({
    familyId: r.familyId,
    base: toAmount(r.base),
    amount: toAmount(r.amount),
    slices: r.slices.map((s) => ({
      from: s.from,
      rate: s.rate,
      base: toAmount(s.base),
      amount: toAmount(s.amount),
    })),
  }));

type DetailParts = Pick<DetailView, 'lines' | 'pending'> & {
  readonly row: RowView;
  readonly breakdown: Breakdown;
};
const detailOf = (
  book: MonthBook,
  ctx: DossierContext,
  employeeId: string | null,
  { row, breakdown: b, lines, pending }: DetailParts,
): DetailView => ({
  ...row,
  month: book.month,
  basis: b.terms.basis,
  tierMode: b.terms.tierMode,
  ladders: b.ladders.map(({ familyId, ...ladder }) => ({
    ...ladder,
    family: familyRef(book.families, familyId),
    tiers: b.terms.ladders.find((l) => l.familyId === familyId)?.tiers ?? [],
  })),
  adjustments: b.adjustments.map(({ month, before, after }) => ({
    month,
    before,
    after,
    amount: toAmount(D(after).minus(before)),
  })),
  lines,
  pending,
  correctionReason: null,
  validatedAt: null,
  validatedBy: null,
  paidBy: null,
  viaPayroll: paidOnPayslip(ctx, employeeId),
});

export const paidOnPayslip = (ctx: DossierContext, employeeId: string | null): boolean =>
  employeeId !== null && ctx.entitlements.modules.payroll_hr;

export const openBreakdown = (o: OpenMonth): Breakdown => ({
  terms: copyTerms(o.terms),
  ladders: ladderText(o.result.ladders),
  adjustments: o.result.adjustments.map((a) => ({
    month: a.month,
    before: toAmount(a.before),
    after: toAmount(a.after),
    terms: copyTerms(o.termsOf(a.month)),
  })),
});
const copyTerms = (t: Terms): Breakdown['terms'] => ({
  ...t,
  ladders: t.ladders.map((l) => ({ ...l, tiers: l.tiers.map((tier) => ({ ...tier })) })),
});

type Documents = ReadonlyMap<string, CommissionFigures>;
type Names = ReadonlyMap<string, string>;

async function clientNames(
  deps: Pick<CommissionDeps, 'partners'>,
  tx: TenantTx,
  documents: Documents,
): Promise<Names> {
  const ids = [...new Set([...documents.values()].map((d) => d.partnerId))];
  return new Map((await deps.partners.summaries(tx, ids)).map((p) => [p.id, p.name]));
}

function documentRef(documents: Documents, names: Names, id: string) {
  const document = documents.get(id);
  if (!document) throw new Error(`Commission on document ${id}, which is not validated`);
  const { number, type, partnerId } = document;
  return { document: { id, number, type }, client: names.get(partnerId) ?? '' };
}

/** One line per payment and document, whatever the number of scales it is spread over. */
function linesOf(
  rows: readonly StoredAccrual[],
  documents: Documents,
  names: Names,
): DetailView['lines'] {
  const groups = Map.groupBy(rows, (r) => `${r.allocationId} ${r.documentId}`);
  return [...groups.values()]
    .flatMap((group) => {
      const [first] = group;
      if (!first) return [];
      const collected = sum(group.map((r) => r.collected));
      const ref = documentRef(documents, names, first.documentId);
      const comesIn = ref.document.type === 'FACTURE';
      const kind =
        comesIn === collected.isNegative() ? 'REVERSED' : comesIn ? 'COLLECTED' : 'GIVEN_BACK';
      return [
        {
          ...ref,
          kind: kind as DetailView['lines'][number]['kind'],
          date: first.occurredOn,
          month: monthOf(first.collectedOn),
          collected: toAmount(collected),
          base: toAmount(sum(group.map((r) => r.base))),
        },
      ];
    })
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

export async function openDetail(
  deps: Pick<CommissionDeps, 'partners'>,
  tx: TenantTx,
  ctx: DossierContext,
  book: MonthBook,
  o: OpenMonth,
): Promise<DetailView> {
  const names = await clientNames(deps, tx, book.documents);
  return detailOf(book, ctx, o.rep.employeeId, {
    row: openRow(o),
    breakdown: openBreakdown(o),
    lines: linesOf(o.rows, book.documents, names),
    pending: o.pending.map((p) => ({
      ...documentRef(book.documents, names, p.documentId),
      reason: p.reason,
      amount: toAmount(p.amount),
    })),
  });
}

export async function validatedDetail(
  deps: Pick<CommissionDeps, 'partners'>,
  tx: TenantTx,
  ctx: DossierContext,
  book: MonthBook,
  s: StatementRow,
): Promise<DetailView> {
  const rows = await findAccruals(tx, ctx, { statementId: s.id });
  const documents = await commissionFigures(
    tx,
    ctx,
    rows.map((r) => r.documentId),
  );
  const names = await clientNames(deps, tx, documents);
  return {
    ...detailOf(book, ctx, s.salesRep.employeeId, {
      row: validatedRow(s, book.undone),
      breakdown: breakdown.parse(s.breakdown),
      lines: linesOf(rows, documents, names),
      pending: [],
    }),
    correctionReason: s.correctionReason,
    validatedAt: s.validatedAt?.toISOString() ?? null,
    validatedBy: s.validatedBy?.fullName ?? null,
    paidBy: !isPaid(s, book.undone) ? null : s.payrollRunId ? 'PAYROLL' : 'TREASURY',
  };
}
