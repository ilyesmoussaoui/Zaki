import { computeDocument, FiscalError, type RulesetContent } from '@zaki/fiscal-engine';
import { AppError } from '../../../platform/kernel/index.js';
import { D, invalidField, ONE, text4, ZERO, type Exact } from '../../catalog-colisage/index.js';

export interface PricedLine {
  /** In the packaging it is bought by. */
  readonly quantity: string;
  readonly unitPriceHt: string;
  readonly discountRate: string;
  readonly tvaCode: string;
}
export interface PurchaseAmounts {
  readonly lines: readonly {
    readonly discountAmount: string;
    readonly lineHt: string;
    readonly tvaRate: string;
  }[];
  readonly taxes: readonly {
    readonly tvaCode: string;
    readonly tvaRate: string;
    readonly baseHt: string;
    readonly tvaAmount: string;
  }[];
  readonly totalHt: string;
  readonly totalTva: string;
  readonly totalTtc: string;
}

/** Our calculation and the supplier's may round differently. More than this is a mistake. */
const TOLERANCE = ONE;

/**
 * Amounts of a purchase. What the supplier printed is what is owed and what may be deducted, so
 * their TVA replaces ours when the two differ by rounding only.
 */
export function purchaseAmounts(
  rules: RulesetContent,
  input: {
    readonly lines: readonly PricedLine[];
    readonly discountAmount: string;
    readonly supplierTva?:
      readonly { readonly tvaCode: string; readonly tvaAmount: string }[] | undefined;
  },
): PurchaseAmounts {
  for (const [index, line] of input.lines.entries()) {
    if (!rules.tvaRates.some((rate) => rate.code === line.tvaCode)) {
      throw invalidField(`lines.${index}.tvaCode`, 'unknown');
    }
  }
  const computed = compute(rules, input);
  const printed = new Map((input.supplierTva ?? []).map((tax) => [tax.tvaCode, D(tax.tvaAmount)]));
  const taxes = computed.taxes.map((tax) => {
    const own = printed.get(tax.tvaCode) ?? tax.tva;
    printed.delete(tax.tvaCode);
    if (own.minus(tax.tva).abs().gt(TOLERANCE) || (tax.isExempt && !own.isZero())) {
      throw new AppError('purchasing.supplier_tva_mismatch', {
        params: { tvaCode: tax.tvaCode, expected: text4(tax.tva) },
      });
    }
    return {
      tvaCode: tax.tvaCode,
      tvaRate: text4(tax.rate),
      baseHt: text4(tax.base),
      tvaAmount: text4(own),
      own,
    };
  });
  if (printed.size > 0) throw invalidField('supplierTva', 'unused_rate');
  const tva = taxes.reduce<Exact>((sum, tax) => sum.plus(tax.own), ZERO);
  return {
    lines: computed.lines.map((line) => ({
      discountAmount: text4(line.discount),
      lineHt: text4(line.ht),
      tvaRate: text4(line.tvaRate),
    })),
    taxes: taxes.map(({ own: _, ...tax }) => tax),
    totalHt: text4(computed.ht),
    totalTva: text4(tva),
    totalTtc: text4(computed.ht.plus(tva)),
  };
}

function compute(
  rules: RulesetContent,
  input: { readonly lines: readonly PricedLine[]; readonly discountAmount: string },
) {
  try {
    return computeDocument(rules, {
      lines: input.lines.map((line, index) => ({
        lineNo: index + 1,
        quantity: line.quantity,
        unitPrice: line.unitPriceHt,
        discounts: [line.discountRate],
        tvaCode: line.tvaCode,
      })),
      discount: { amount: input.discountAmount },
    });
  } catch (error) {
    const field = error instanceof FiscalError ? FIELDS[error.code] : undefined;
    if (!field) throw error;
    const at = error instanceof FiscalError ? Number(error.params.line ?? 1) - 1 : 0;
    throw invalidField(field.path.replace('#', String(at)), field.code);
  }
}
const FIELDS: Readonly<Record<string, { path: string; code: string }>> = {
  QUANTITY_NOT_POSITIVE: { path: 'lines.#.quantity', code: 'not_positive' },
  DISCOUNT_ABOVE_TOTAL: { path: 'discountAmount', code: 'above_total' },
  NOT_WHOLE_CENTIMES: { path: 'discountAmount', code: 'not_whole_centimes' },
};
