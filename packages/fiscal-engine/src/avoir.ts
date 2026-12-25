import { D, FiscalError, roundMoney, sum, ZERO, type Amount, type Decimal } from './decimal.js';

/** A line of the invoice, with what earlier avoirs already took from it. */
export interface CreditableLine {
  readonly lineNo: number;
  readonly tvaCode: string;
  /** Rate printed on the invoice. An avoir never uses today's rate. */
  readonly tvaRate: Amount;
  readonly quantity: Amount;
  readonly ht: Amount;
  /** Quantity already returned. */
  readonly returnedQuantity: Amount;
  /** HT already credited for returned goods. */
  readonly returnedHt: Amount;
  /** HT already credited by price corrections, without any return. */
  readonly correctedHt: Amount;
}

/** Goods that come back, or a price correction on goods the client keeps. */
export type CreditRequest =
  | { readonly lineNo: number; readonly quantity: Amount }
  | { readonly lineNo: number; readonly ht: Amount };

export interface AvoirAmounts {
  readonly lines: readonly {
    readonly lineNo: number;
    readonly tvaCode: string;
    readonly tvaRate: Decimal;
    /** Zero for a price correction. */
    readonly quantity: Decimal;
    readonly ht: Decimal;
  }[];
  readonly taxes: readonly {
    readonly tvaCode: string;
    readonly rate: Decimal;
    readonly base: Decimal;
    readonly tva: Decimal;
  }[];
  readonly ht: Decimal;
  readonly tva: Decimal;
  readonly ttc: Decimal;
}

/**
 * fiscal-dz.md, section 5.6. Amounts are cumulative: each avoir takes what all avoirs
 * should total so far, less what was already credited. The parts therefore always add up
 * to the invoice, to the centime.
 */
export function computeAvoir(
  invoice: {
    readonly lines: readonly CreditableLine[];
    /** TVA already credited, by code. */
    readonly creditedTva: Readonly<Record<string, Amount>>;
  },
  requests: readonly CreditRequest[],
): AvoirAmounts {
  if (requests.length === 0) throw new FiscalError('AVOIR_EMPTY');
  if (new Set(requests.map((r) => r.lineNo)).size !== requests.length) {
    throw new FiscalError('LINE_NO_DUPLICATE');
  }
  const credited = requests.map((request) => {
    const line = invoice.lines.find((l) => l.lineNo === request.lineNo);
    const at = { line: `${request.lineNo}` };
    if (!line) throw new FiscalError('AVOIR_LINE_UNKNOWN', at);
    const before = D(line.returnedHt);
    // What the goods are worth once earlier price corrections are taken off.
    const worth = D(line.ht).minus(line.correctedHt);
    let quantity = ZERO;
    let ht: Decimal;
    if ('quantity' in request) {
      quantity = D(request.quantity);
      const returned = D(line.returnedQuantity).plus(quantity);
      if (quantity.lte(0)) throw new FiscalError('QUANTITY_NOT_POSITIVE', at);
      if (returned.gt(line.quantity)) throw new FiscalError('AVOIR_QUANTITY_EXCEEDED', at);
      const target = roundMoney(worth.times(returned).div(line.quantity));
      // A correction made after a first return can bring the target below what was given.
      ht = target.lte(before) ? ZERO : target.minus(before);
    } else {
      ht = D(request.ht);
      if (ht.lte(0) || !roundMoney(ht).eq(ht)) throw new FiscalError('AVOIR_AMOUNT_INVALID', at);
      if (ht.gt(worth.minus(before))) throw new FiscalError('AVOIR_AMOUNT_EXCEEDED', at);
    }
    return { lineNo: line.lineNo, tvaCode: line.tvaCode, tvaRate: D(line.tvaRate), quantity, ht };
  });

  const taxes = [...new Set(credited.map((l) => l.tvaCode))]
    .map((tvaCode) => {
      const mine = credited.filter((l) => l.tvaCode === tvaCode);
      const rate = mine[0]?.tvaRate ?? ZERO;
      const base = sum(mine.map((l) => l.ht));
      const earlier = sum(
        invoice.lines
          .filter((l) => l.tvaCode === tvaCode)
          .flatMap((l) => [l.returnedHt, l.correctedHt]),
      );
      const target = roundMoney(earlier.plus(base).times(rate).div(100));
      return { tvaCode, rate, base, tva: target.minus(D(invoice.creditedTva[tvaCode] ?? ZERO)) };
    })
    .sort((a, b) => b.rate.cmp(a.rate) || (a.tvaCode < b.tvaCode ? -1 : 1));
  const ht = sum(credited.map((l) => l.ht));
  const tva = sum(taxes.map((t) => t.tva));
  return { lines: credited, taxes, ht, tva, ttc: ht.plus(tva) };
}

/** Everything that is still left on the invoice: a cancellation. */
export const remainingCredit = (lines: readonly CreditableLine[]): CreditRequest[] =>
  lines.flatMap((l): CreditRequest[] => {
    const quantity = D(l.quantity).minus(l.returnedQuantity);
    if (quantity.gt(0)) return [{ lineNo: l.lineNo, quantity }];
    return [];
  });
