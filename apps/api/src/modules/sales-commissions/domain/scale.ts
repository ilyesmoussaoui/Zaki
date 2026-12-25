import { D, roundMoney, sum, ZERO, type Decimal } from '@zaki/fiscal-engine';

export type TierMode = 'PROGRESSIVE' | 'WHOLE';
export type Basis = 'COLLECTED_AMOUNT' | 'COLLECTED_HT' | 'COLLECTED_MARGIN';

export interface Tier {
  readonly from: string;
  /** A percentage. */
  readonly rate: string;
}
export interface Ladder {
  /** Null: everything that no other scale of the plan names. */
  readonly familyId: string | null;
  /** Rising. The first starts at 0. */
  readonly tiers: readonly Tier[];
}
/** What a plan says at a given moment. A validated month keeps its copy. */
export interface Terms {
  readonly basis: Basis;
  readonly tierMode: TierMode;
  readonly ladders: readonly Ladder[];
}

export interface Slice {
  readonly from: string;
  readonly rate: string;
  readonly base: Decimal;
  /** Exact. Only the total of a scale is rounded. */
  readonly amount: Decimal;
}
export interface LadderResult {
  readonly familyId: string | null;
  readonly base: Decimal;
  readonly amount: Decimal;
  readonly slices: readonly Slice[];
}

const share = (base: Decimal, tier: Tier): Slice => ({
  ...tier,
  base,
  amount: base.times(tier.rate).div('100'),
});

function slicesOf(mode: TierMode, tiers: readonly Tier[], base: Decimal): Slice[] {
  const reached = tiers.filter((tier, i) => i === 0 || base.gte(tier.from));
  if (mode === 'WHOLE') {
    const last = reached.at(-1);
    return last ? [share(base, last)] : [];
  }
  return reached.map((tier, i) => {
    const next = reached[i + 1];
    return share((next ? D(next.from) : base).minus(tier.from), tier);
  });
}

/**
 * One scale over one month. A negative month, where more was given back than collected, costs
 * exactly what the same positive month would have earned.
 */
export function applyLadder(mode: TierMode, ladder: Ladder, base: Decimal): LadderResult {
  const slices = slicesOf(mode, ladder.tiers, base.abs());
  const signed = base.isNegative()
    ? slices.map((s) => ({ ...s, base: s.base.neg(), amount: s.amount.neg() }))
    : slices;
  return {
    familyId: ladder.familyId,
    base,
    amount: roundMoney(sum(signed.map((s) => s.amount))),
    slices: signed,
  };
}

export type Bases = ReadonlyMap<string | null, Decimal>;

export const applyTerms = (terms: Terms, bases: Bases): LadderResult[] =>
  terms.ladders.map((ladder) =>
    applyLadder(terms.tierMode, ladder, bases.get(ladder.familyId) ?? ZERO),
  );
export const amountOf = (results: readonly LadderResult[]): Decimal =>
  sum(results.map((r) => r.amount));

/** The first problem of a scale, as the field it is in and a code. */
export function ladderDefect(ladders: readonly Ladder[]): { path: string; code: string } | null {
  const seen = new Set<string | null>();
  for (const [i, { familyId, tiers }] of ladders.entries()) {
    if (seen.has(familyId)) return { path: `ladders.${i}.familyId`, code: 'duplicate' };
    seen.add(familyId);
    for (const [j, tier] of tiers.entries()) {
      const before = tiers[j - 1];
      const path = `ladders.${i}.tiers.${j}.from`;
      if (!before && !D(tier.from).isZero()) return { path, code: 'must_start_at_zero' };
      if (before && D(tier.from).lte(before.from)) return { path, code: 'must_rise' };
    }
  }
  return null;
}
