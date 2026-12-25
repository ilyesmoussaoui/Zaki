import { D, round2, round4, ZERO, type Exact } from '../../catalog-colisage/index.js';

export type AllocationKey = 'VALUE' | 'WEIGHT' | 'VOLUME' | 'QUANTITY';
export type Measure = 'WEIGHT' | 'VOLUME';

/** One product of one foreign invoice. */
export interface CostLine {
  readonly id: string;
  /** In base units. */
  readonly quantity: Exact;
  /** Price of the goods in dinars. */
  readonly value: Exact;
  /** Of the whole line. Null when nobody knows it. */
  readonly weight: Exact | null;
  readonly volume: Exact | null;
}
export interface CostCharge {
  readonly id: string;
  readonly amount: Exact;
  readonly key: AllocationKey;
}
export interface LineCost {
  readonly charges: Exact;
  readonly landed: Exact;
  /** Of one base unit. */
  readonly unitCost: Exact;
  /** Landed cost for one dinar of goods. Null for free samples. */
  readonly coefficient: Exact | null;
}
export interface LandedCost {
  readonly goods: Exact;
  readonly charges: Exact;
  readonly landed: Exact;
  readonly missing: readonly { readonly lineId: string; readonly measure: Measure }[];
  /** Empty while a measure is missing: a partial share would look like a final cost. */
  readonly lines: ReadonlyMap<string, LineCost>;
  readonly shares: readonly {
    readonly chargeId: string;
    readonly lineId: string;
    readonly amount: Exact;
  }[];
}

export const total = (values: readonly Exact[]): Exact =>
  values.reduce<Exact>((sum, value) => sum.plus(value), ZERO);

/**
 * Splits an amount in proportion to the weights, in whole centimes. The heaviest share takes the
 * centimes lost to rounding, so the parts always add up to the amount.
 */
export function share(amount: Exact, weights: readonly Exact[]): Exact[] {
  const all = total(weights);
  if (all.isZero()) throw new Error('Nothing to share an amount by');
  const parts = weights.map((weight) => round2(amount.mul(weight).div(all)));
  const heaviest = weights.reduce(
    (best, weight, index) => (weight.gt(weights[best] ?? ZERO) ? index : best),
    0,
  );
  const rest = amount.minus(total(parts));
  return parts.map((part, index) => (index === heaviest ? part.plus(rest) : part));
}

/** Amounts of one paper in dinars. Their sum is its printed total at the rate, to the centime. */
export function inDinars(amounts: readonly Exact[], rate: Exact): Exact[] {
  const all = total(amounts);
  if (all.isZero()) return amounts.map(() => ZERO);
  return share(round2(all.mul(rate)), amounts);
}

const MEASURE_OF = { WEIGHT: 'weight', VOLUME: 'volume' } as const;

/** What each line costs once every charge of the file is spread over the goods. */
export function landedCost(lines: readonly CostLine[], charges: readonly CostCharge[]): LandedCost {
  const goods = total(lines.map((line) => line.value));
  const added = total(charges.map((charge) => charge.amount));
  const missing = (['WEIGHT', 'VOLUME'] as const)
    .filter((measure) => charges.some((charge) => charge.key === measure))
    .flatMap((measure) =>
      lines
        .filter((line) => !line[MEASURE_OF[measure]]?.gt(0))
        .map((line) => ({ lineId: line.id, measure })),
    );
  const totals = { goods, charges: added, landed: goods.plus(added), missing };
  if (missing.length > 0 || lines.length === 0) return { ...totals, lines: new Map(), shares: [] };

  const weightOf = (line: CostLine, key: AllocationKey): Exact => {
    if (key === 'QUANTITY') return line.quantity;
    if (key === 'VALUE') return line.value;
    return line[MEASURE_OF[key]] ?? ZERO;
  };
  const shares = charges.flatMap((charge) => {
    const chosen = lines.map((line) => weightOf(line, charge.key));
    // Goods sent free of charge have no value to share by.
    const weights = total(chosen).isZero() ? lines.map((line) => line.quantity) : chosen;
    const parts = share(charge.amount, weights);
    return lines.map((line, index) => ({
      chargeId: charge.id,
      lineId: line.id,
      amount: parts[index] ?? ZERO,
    }));
  });
  const costs = lines.map((line): [string, LineCost] => {
    const own = total(shares.flatMap((part) => (part.lineId === line.id ? [part.amount] : [])));
    const landed = line.value.plus(own);
    return [
      line.id,
      {
        charges: own,
        landed,
        unitCost: round4(landed.div(line.quantity)),
        coefficient: line.value.isZero() ? null : round4(landed.div(line.value)),
      },
    ];
  });
  return { ...totals, lines: new Map(costs), shares };
}

/** Half of the last decimal of a unit cost, then of a value: stock holds nothing smaller. */
const PER_UNIT = D('0.00005');
const PER_LINE = D('0.0001');

/** What is missing from stock for one line. Rounding of the unit cost is not a difference. */
export function gap(line: {
  readonly quantity: Exact;
  readonly landed: Exact;
  readonly booked: Exact;
}): Exact {
  const difference = line.landed.minus(line.booked);
  return difference.abs().lte(line.quantity.mul(PER_UNIT).plus(PER_LINE)) ? ZERO : difference;
}

export interface CustomsDates {
  readonly shippedOn: Date | null;
  readonly arrivedOn: Date | null;
}
/** Until the reception the dates say where the goods are. */
export const statusOf = ({ shippedOn, arrivedOn }: CustomsDates) =>
  arrivedOn ? 'CUSTOMS' : shippedOn ? 'IN_TRANSIT' : 'OPEN';
