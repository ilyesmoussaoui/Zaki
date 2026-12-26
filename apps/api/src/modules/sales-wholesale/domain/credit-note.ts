import { computeAvoir, FiscalError, type CreditRequest } from '@zaki/fiscal-engine';
import { D, max, round2, sum, text4, ZERO, type Money } from './money.js';
import { withServices, type TaxRow } from './totals.js';

export interface InvoiceLine {
  readonly id: string;
  readonly lineNo: number;
  readonly tvaCode: string;
  readonly tvaRate: Money;
  /** In base units. */
  readonly quantity: Money;
  readonly packagingQuantity: Money;
  readonly unitPriceHt: Money;
  /** The line's own discount. 100 for bonus goods. */
  readonly discountRate: Money;
  /** Its part of the discount on the whole invoice. */
  readonly documentDiscount: Money;
  readonly ht: Money;
  readonly isService: boolean;
}
export interface EarlierCredits {
  readonly lines: readonly {
    readonly lineId: string;
    readonly quantity: Money;
    readonly ht: Money;
    readonly isCorrection: boolean;
  }[];
  readonly taxes: readonly { readonly tvaCode: string; readonly tva: Money }[];
}
export interface CreditedLine {
  readonly source: InvoiceLine;
  readonly packagingQuantity: Money;
  readonly quantity: Money;
  readonly unitPriceHt: Money;
  readonly discount: Money;
  /** Taken off with the discount of the whole invoice, or by an earlier avoir. */
  readonly documentDiscount: Money;
  readonly ht: Money;
}
export interface CreditNoteAmounts {
  readonly lines: readonly CreditedLine[];
  readonly taxes: readonly TaxRow[];
  readonly gross: Money;
  readonly discount: Money;
  readonly documentDiscount: Money;
  readonly ht: Money;
  readonly tva: Money;
  readonly ttc: Money;
}

/** Give back a quantity, in base units, or take an amount off the line. */
export type CreditWish =
  | { readonly lineId: string; readonly quantity: Money }
  | { readonly lineId: string; readonly amountHt: Money };

/** What is left to credit, line by line. Bonus goods come back for nothing. */
export function everythingLeft(
  invoice: readonly InvoiceLine[],
  earlier: EarlierCredits,
): CreditWish[] {
  return invoice.flatMap((line) => {
    const quantity = line.quantity.minus(returnedOf(line, earlier).quantity);
    return quantity.gt(ZERO) ? [{ lineId: line.id, quantity }] : [];
  });
}

const returnedOf = (line: InvoiceLine, earlier: EarlierCredits) => {
  const mine = earlier.lines.filter((l) => l.lineId === line.id);
  const returns = mine.filter((l) => !l.isCorrection);
  return {
    quantity: sum(returns.map((l) => l.quantity)),
    ht: sum(returns.map((l) => l.ht)),
    corrected: sum(mine.filter((l) => l.isCorrection).map((l) => l.ht)),
  };
};

/**
 * Amounts of an avoir from the invoice as it was printed: its prices, its rates and its
 * discounts, never those of today. Throws a `FiscalError` when more is asked than is left.
 */
export function computeCreditNote(
  invoice: readonly InvoiceLine[],
  earlier: EarlierCredits,
  wishes: readonly CreditWish[],
): CreditNoteAmounts {
  const lineOf = (id: string) => {
    const line = invoice.find((l) => l.id === id);
    if (!line) throw new FiscalError('AVOIR_LINE_UNKNOWN');
    return line;
  };
  const creditedTva: Record<string, Money> = {};
  for (const tax of earlier.taxes) {
    creditedTva[tax.tvaCode] = (creditedTva[tax.tvaCode] ?? ZERO).plus(tax.tva);
  }
  const amounts = computeAvoir(
    {
      lines: invoice.map((line) => {
        const before = returnedOf(line, earlier);
        return {
          ...line,
          returnedQuantity: before.quantity,
          returnedHt: before.ht,
          correctedHt: before.corrected,
        };
      }),
      creditedTva,
    },
    wishes.map((wish): CreditRequest => {
      const { lineNo } = lineOf(wish.lineId);
      return 'quantity' in wish
        ? { lineNo, quantity: wish.quantity }
        : { lineNo, ht: wish.amountHt };
    }),
  );

  const lines = amounts.lines.map((credited, index): CreditedLine => {
    const wish = wishes[index];
    if (!wish) throw new Error('The engine answers in the order of the requests');
    const source = lineOf(wish.lineId);
    if (!('quantity' in wish)) {
      // An amount off the price: shown as one line whose price is that amount.
      return {
        source,
        packagingQuantity: D('1'),
        quantity: D('1'),
        unitPriceHt: credited.ht,
        discount: ZERO,
        documentDiscount: ZERO,
        ht: credited.ht,
      };
    }
    const packagingQuantity = D(
      text4(wish.quantity.times(source.packagingQuantity).div(source.quantity)),
    );
    const gross = round2(packagingQuantity.times(source.unitPriceHt));
    const reduction = max(gross.minus(credited.ht), ZERO);
    // Said apart from the line's own discount, as on the invoice, so that the paper adds up.
    const hasOther =
      source.documentDiscount.gt(ZERO) || returnedOf(source, earlier).corrected.gt(ZERO);
    const own = round2(gross.times(source.discountRate).div(100));
    const documentDiscount = hasOther ? max(reduction.minus(own), ZERO) : ZERO;
    return {
      source,
      packagingQuantity,
      quantity: wish.quantity,
      unitPriceHt: source.unitPriceHt,
      discount: reduction.minus(documentDiscount),
      documentDiscount,
      ht: credited.ht,
    };
  });
  const discount = sum(lines.map((line) => line.discount));
  const documentDiscount = sum(lines.map((line) => line.documentDiscount));
  return {
    lines,
    taxes: withServices(
      amounts.taxes,
      lines.map((line) => ({
        tvaCode: line.source.tvaCode,
        isService: line.source.isService,
        ht: line.ht,
      })),
    ),
    gross: sum([amounts.ht, discount, documentDiscount]),
    discount,
    documentDiscount,
    ht: amounts.ht,
    tva: amounts.tva,
    ttc: amounts.ttc,
  };
}
