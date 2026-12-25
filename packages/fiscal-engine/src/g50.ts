import { D, Decimal, sum, ZERO, type Amount } from './decimal.js';

export type TaxEntryKind =
  'TVA_COLLECTED' | 'TVA_DEDUCTIBLE' | 'TVA_REGULARISATION' | 'STAMP_DUTY' | 'IRG_WITHHELD';

/** The part of a tax entry that the monthly return reads. */
export interface G50Entry {
  readonly kind: TaxEntryKind;
  readonly rate: Amount | null;
  /** Signed: an avoir is negative. */
  readonly base: Amount;
  readonly amount: Amount;
  readonly isLate: boolean;
  readonly isDeductible: boolean;
  readonly isCapitalGood: boolean;
  /** Percent. Null when the whole tax is deductible. */
  readonly prorata: Amount | null;
}

export type G50LineKey =
  | 'SALES_TVA19'
  | 'SALES_TVA9'
  | 'SALES_EXEMPT'
  | 'TVA_REGULARISATION'
  | 'DEDUCTIBLE_GOODS_SERVICES'
  | 'DEDUCTIBLE_CAPITAL_GOODS'
  | 'DEDUCTIBLE_CATCHUP'
  | 'CREDIT_BROUGHT_FORWARD'
  | 'TVA_DUE'
  | 'CREDIT_CARRIED_FORWARD'
  | 'STAMP_DUTY'
  | 'IRG_SALARIES'
  | 'OTHER_MANUAL'
  | 'TOTAL_PAYABLE';

export interface G50Line {
  readonly key: string;
  readonly rate: Decimal | null;
  readonly base: Decimal;
  readonly amount: Decimal;
  readonly entries: number;
}

export interface G50Totals {
  readonly turnover: Decimal;
  readonly turnoverExempt: Decimal;
  readonly collected: Decimal;
  readonly regularisation: Decimal;
  /** Goods, services and equipment of the month. */
  readonly deductible: Decimal;
  readonly deductibleLate: Decimal;
  readonly creditBroughtForward: Decimal;
  readonly creditCarriedForward: Decimal;
  readonly tvaDue: Decimal;
  readonly stampDuty: Decimal;
  readonly irg: Decimal;
  readonly other: Decimal;
  readonly toPay: Decimal;
  /** TVA on purchases that may not be deducted. Shown, never added. */
  readonly refused: Decimal;
}

/**
 * The return line an entry belongs to. Null: it is on no line, because the deduction was
 * refused. A rate has its own line, `SALES_TVA19`, so a new legal rate needs no code.
 */
export function g50LineOf(entry: Omit<G50Entry, 'base' | 'amount' | 'prorata'>): string | null {
  switch (entry.kind) {
    case 'TVA_COLLECTED': {
      const rate = entry.rate === null ? ZERO : D(entry.rate);
      return rate.isZero() ? 'SALES_EXEMPT' : `SALES_TVA${rate.toFixed().replace('.', '_')}`;
    }
    case 'TVA_REGULARISATION':
      return 'TVA_REGULARISATION';
    case 'TVA_DEDUCTIBLE':
      if (!entry.isDeductible) return null;
      if (entry.isLate) return 'DEDUCTIBLE_CATCHUP';
      return entry.isCapitalGood ? 'DEDUCTIBLE_CAPITAL_GOODS' : 'DEDUCTIBLE_GOODS_SERVICES';
    case 'STAMP_DUTY':
      return 'STAMP_DUTY';
    case 'IRG_WITHHELD':
      return 'IRG_SALARIES';
  }
}

/** Tax that counts on the return, after the yearly prorata. */
export const countedAmount = (entry: G50Entry): Decimal =>
  entry.kind === 'TVA_DEDUCTIBLE' && entry.prorata !== null
    ? D(entry.amount).times(entry.prorata).div(100).toDecimalPlaces(2)
    : D(entry.amount);

/** fiscal-dz.md, section 12.2. */
export function computeG50(input: {
  readonly entries: readonly G50Entry[];
  readonly creditBroughtForward: Amount;
  readonly other: Amount;
}): { lines: G50Line[]; totals: G50Totals } {
  const byLine = new Map<string, G50Entry[]>();
  let refused = ZERO;
  for (const entry of input.entries) {
    const key = g50LineOf(entry);
    if (key === null) refused = refused.plus(entry.amount);
    else byLine.set(key, [...(byLine.get(key) ?? []), entry]);
  }
  const amountOf = (key: string) => sum((byLine.get(key) ?? []).map(countedAmount));
  const baseOf = (key: string) => sum((byLine.get(key) ?? []).map((e) => e.base));

  const sales = [...byLine.keys()].filter((k) => k.startsWith('SALES_'));
  const collected = sum(sales.map(amountOf));
  const regularisation = amountOf('TVA_REGULARISATION');
  const deductible = amountOf('DEDUCTIBLE_GOODS_SERVICES').plus(
    amountOf('DEDUCTIBLE_CAPITAL_GOODS'),
  );
  const deductibleLate = amountOf('DEDUCTIBLE_CATCHUP');
  const broughtForward = D(input.creditBroughtForward);
  const net = collected
    .plus(regularisation)
    .minus(deductible)
    .minus(deductibleLate)
    .minus(broughtForward);
  const tvaDue = Decimal.max(ZERO, net);
  const creditCarriedForward = Decimal.max(ZERO, net.neg());
  const stampDuty = amountOf('STAMP_DUTY');
  const irg = amountOf('IRG_SALARIES');
  const other = D(input.other);
  const toPay = tvaDue.plus(stampDuty).plus(irg).plus(other);

  const lines: G50Line[] = [...byLine].map(([key, entries]) => ({
    key,
    rate: key.startsWith('SALES_') ? D(entries[0]?.rate ?? ZERO) : null,
    base: baseOf(key),
    amount: amountOf(key),
    entries: entries.length,
  }));
  const computed = (key: G50LineKey, amount: Decimal) =>
    lines.push({ key, rate: null, base: ZERO, amount, entries: 0 });
  computed('CREDIT_BROUGHT_FORWARD', broughtForward);
  computed('TVA_DUE', tvaDue);
  computed('CREDIT_CARRIED_FORWARD', creditCarriedForward);
  computed('OTHER_MANUAL', other);
  computed('TOTAL_PAYABLE', toPay);

  return {
    lines,
    totals: {
      turnover: sum(sales.map(baseOf)),
      turnoverExempt: baseOf('SALES_EXEMPT'),
      collected,
      regularisation,
      deductible,
      deductibleLate,
      creditBroughtForward: broughtForward,
      creditCarriedForward,
      tvaDue,
      stampDuty,
      irg,
      other,
      toPay,
      refused,
    },
  };
}
