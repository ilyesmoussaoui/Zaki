import type { Decimal } from '@zaki/fiscal-engine';
import type { TenantTx } from '../../../platform/database/index.js';
import type { DossierContext } from '../../../platform/kernel/index.js';
import { ancestry, findProducts } from '../../catalog-colisage/index.js';
import type { CustomerMatch } from '../../partners/index.js';
import { commissionFigures, type CommissionFigures } from '../../sales-wholesale/index.js';
import { flowsOf, sharesOf, type Flow } from '../domain/earning.js';
import { firstDay, lastDay, monthOf, monthsBefore, type Month } from '../domain/month.js';
import type { Terms } from '../domain/scale.js';
import type { CommissionDeps } from '../ports.js';
import { isoDate } from '../repository/convert.js';
import type { AssignmentRow, Families } from '../repository/plans.js';
import { findAccruals, type StoredAccrual } from '../repository/statements.js';

/** A payment matched with an invoice later than this is unheard of. A late check is not. */
const MONTHS_LOOKED_BACK = 12;

export interface PendingLine {
  readonly salesRepId: string;
  readonly planId: string;
  readonly reason: 'CHECK_NOT_CASHED' | 'COST_UNKNOWN';
  readonly documentId: string;
  readonly amount: Decimal;
}
export interface Collected {
  /** Not in any validated month yet. */
  readonly rows: readonly StoredAccrual[];
  readonly pending: readonly PendingLine[];
  readonly documents: ReadonlyMap<string, CommissionFigures>;
}

/**
 * Everything that reps have earned up to the end of a month and that no validated month holds.
 * It is read from the ledger each time, so nothing can be missed: not the weeks when the
 * module was off, a check that the bank pays months later, or a van that comes back late.
 */
export async function collect(
  deps: Pick<CommissionDeps, 'partners' | 'collections'>,
  tx: TenantTx,
  ctx: DossierContext,
  request: {
    readonly month: Month;
    readonly assignments: readonly AssignmentRow[];
    /** The terms of a plan for one rep in one month. */
    readonly termsFor: (salesRepId: string, planId: string, month: Month) => Terms;
    readonly families: Families;
  },
): Promise<Collected> {
  const to = lastDay(request.month);
  const period = { from: firstDay(monthsBefore(request.month, MONTHS_LOOKED_BACK)), to };
  const matches = await deps.partners.ledger.customerMatches(tx, ctx, {
    ...period,
    paymentIds: await deps.collections.checksCollected(tx, ctx, period),
  });
  const stored = await findAccruals(tx, ctx, {
    allocationId: { in: matches.flatMap((m) => (m.reversesId ? [m.id, m.reversesId] : [m.id])) },
  });
  const counted = Map.groupBy(stored, (row) => row.allocationId);
  // Each rep and plan is validated apart, so a match can be counted for one and not another.
  const done = new Set(stored.map(shareKey));
  const onTwoPlans = [...Map.groupBy(request.assignments, (a) => a.salesRepId).values()].some(
    (own) => new Set(own.map((a) => a.planId)).size > 1,
  );
  const shared = (m: CustomerMatch) => m.credit.kind === 'AVOIR' || onTwoPlans;

  // What was counted and then undone is taken back as it was counted, whatever changed since.
  const rows: StoredAccrual[] = matches
    .filter((m) => m.reversesId !== null && m.date <= to)
    .flatMap((m) =>
      (counted.get(m.reversesId ?? '') ?? []).map((row) => ({
        ...row,
        allocationId: m.id,
        occurredOn: m.date,
        collected: row.collected.neg(),
        base: row.base.neg(),
      })),
    )
    .filter((row) => !done.has(shareKey(row)));

  // What was undone before it was counted never counts.
  const fresh = matches.filter(
    (m) => m.reversesId === null && !m.released && (!counted.has(m.id) || shared(m)),
  );
  const documentIds = fresh
    .flatMap((m) => [m.debit.salesDocumentId, m.credit.salesDocumentId])
    .filter((id) => id !== null);
  const documents = await commissionFigures(tx, ctx, [
    ...documentIds,
    ...rows.map((r) => r.documentId),
  ]);
  const collectedOn = await deps.collections.collectedOn(
    tx,
    ctx,
    fresh.flatMap((m) => m.credit.paymentId ?? []),
  );
  const flows = fresh
    .flatMap((m) => flowsOf(m, documents, collectedOn))
    .filter((flow) => flow.on === null || flow.on <= to);

  const familyOf = await productFamilies(tx, documents);
  const pending: PendingLine[] = [];
  for (const flow of flows) {
    const document = documents.get(flow.documentId);
    if (!document?.salesRepId) continue;
    for (const a of plansOn(request.assignments, document.salesRepId, flow, to)) {
      const owner = { salesRepId: a.salesRepId, planId: a.planId };
      if (done.has(shareKey({ ...owner, ...flow }))) continue;
      const wait = (reason: PendingLine['reason']) =>
        pending.push({ ...owner, reason, documentId: document.id, amount: flow.amount });
      if (flow.on === null) {
        wait('CHECK_NOT_CASHED');
        continue;
      }
      const terms = request.termsFor(a.salesRepId, a.planId, monthOf(flow.on));
      const shares = sharesOf(flow.amount, document, terms, (productId) =>
        ladderFor(terms, request.families, productId && (familyOf.get(productId) ?? null)),
      );
      if (shares === null) {
        wait('COST_UNKNOWN');
        continue;
      }
      for (const share of shares) {
        rows.push({
          ...owner,
          ...share,
          allocationId: flow.allocationId,
          documentId: document.id,
          collectedOn: flow.on,
          occurredOn: flow.on,
        });
      }
    }
  }
  return { rows, pending, documents };
}

const shareKey = (
  r: Pick<StoredAccrual, 'allocationId' | 'documentId' | 'salesRepId' | 'planId'>,
) => [r.allocationId, r.documentId, r.salesRepId, r.planId].join(' ');

/** A check that is not paid yet is shown to those who would earn on it at the end of the month. */
const plansOn = (
  assignments: readonly AssignmentRow[],
  salesRepId: string,
  flow: Flow,
  monthEnd: string,
) => {
  const day = flow.on ?? monthEnd;
  return assignments.filter(
    (a) =>
      a.salesRepId === salesRepId &&
      isoDate(a.validFrom) <= day &&
      (a.validTo === null || isoDate(a.validTo) >= day),
  );
};

/** The scale of the nearest family above a product, or the general one. */
function ladderFor(
  terms: Terms,
  families: Families,
  familyId: string | null,
): string | null | undefined {
  const scales = new Set(terms.ladders.map((l) => l.familyId));
  const own = ancestry(familyId, families).find((id) => scales.has(id));
  return own ?? (scales.has(null) ? null : undefined);
}

async function productFamilies(
  tx: TenantTx,
  documents: ReadonlyMap<string, CommissionFigures>,
): Promise<Map<string, string | null>> {
  const ids = [...documents.values()].flatMap((d) => d.products.flatMap((p) => p.productId ?? []));
  return new Map((await findProducts(tx, ids)).map((p) => [p.id, p.familyId]));
}
