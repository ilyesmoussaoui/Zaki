import { catchUpDeadline, D, type RulesetContent } from '@zaki/fiscal-engine';
import { addMonths, monthOf, type IsoDate, type MonthStart } from './dates.js';

export type NonDeductibleReason =
  'CASH_OVER_LIMIT' | 'EXEMPT_USE' | 'MISSING_IDENTITY' | 'PRORATA' | 'EXPIRED';

/**
 * The month whose return carries a tax. It is the month of the tax point, or the first later
 * month whose return is not filed yet.
 */
export function declaredPeriod(
  taxPointDate: IsoDate,
  isFiled: (month: MonthStart) => boolean,
): { original: MonthStart; declared: MonthStart; isLate: boolean } {
  const original = monthOf(taxPointDate);
  let declared = original;
  while (isFiled(declared)) declared = addMonths(declared, 1);
  return { original, declared, isLate: declared !== original };
}

export interface PurchaseTax {
  /** Paid to customs. The declaration (D10) is the proof, and customs have no NIF to show. */
  readonly isImport: boolean;
  readonly documentNumber: string | null;
  readonly documentDate: IsoDate | null;
  readonly supplier: {
    readonly name: string | null;
    readonly nif: string | null;
    readonly address: string | null;
  };
  /** Set by the purchasing or treasury module, which know the use and the payment. */
  readonly refused: NonDeductibleReason | null;
  readonly prorata: string | null;
}

/** Why this TVA may not be deducted, or null when it may. fiscal-dz.md, section 5.5. */
export function deductionRefusal(
  content: RulesetContent,
  tax: PurchaseTax,
  declared: MonthStart,
): NonDeductibleReason | null {
  if (tax.refused) return tax.refused;
  const { supplier } = tax;
  const identity = tax.isImport
    ? [tax.documentNumber]
    : [supplier.name, supplier.nif, supplier.address, tax.documentNumber];
  if (!tax.documentDate || identity.some((value) => !value?.trim())) return 'MISSING_IDENTITY';
  if (declared.slice(0, 7) > catchUpDeadline(content, tax.documentDate).lastPeriod) {
    return 'EXPIRED';
  }
  if (tax.prorata !== null && D(tax.prorata).isZero()) return 'PRORATA';
  return null;
}
