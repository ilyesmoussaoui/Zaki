import { D, Decimal, type Amount } from './decimal.js';
import { number, text, type RulesetContent } from './ruleset.js';

export interface SupplierCashCheck {
  /** Cash settles part or all of an invoice above the legal limit. */
  readonly overLimit: boolean;
  readonly limit: Decimal;
  /** TVA that may no longer be deducted. */
  readonly tvaAtRisk: Decimal;
  /** Charge that may no longer be deducted from the taxable result. */
  readonly chargeAtRisk: Decimal;
}

/**
 * fiscal-dz.md, section 5.5. Exactly the limit passes. Part cash counts as cash for the
 * whole invoice, which is the cautious reading (section 13, point 8). Cash paid into the
 * supplier's own account is `CASH_BANK_DEPOSIT` and is not concerned.
 */
export function checkSupplierCash(
  content: RulesetContent,
  invoice: { readonly ttc: Amount; readonly tva: Amount; readonly modes: readonly string[] },
): SupplierCashCheck {
  const limit = number(content, 'supplier_cash_limit_ttc');
  const overLimit = invoice.modes.includes('CASH') && D(invoice.ttc).gt(limit);
  return {
    overLimit,
    limit,
    tvaAtRisk: overLimit ? D(invoice.tva) : new Decimal(0),
    chargeAtRisk: overLimit ? D(invoice.ttc).minus(invoice.tva) : new Decimal(0),
  };
}

/** Whole percent, rounded up (art. 39). Null when nothing was sold: the accountant decides. */
export function prorata(taxable: Amount, exempt: Amount): Decimal | null {
  const total = D(taxable).plus(exempt);
  if (total.lte(0)) return null;
  return Decimal.min(100, Decimal.max(0, D(taxable).times(100).div(total).ceil()));
}

export interface CatchUpDeadline {
  /** Last day on which the return may be filed, `YYYY-MM-DD`. */
  readonly lastDay: string;
  /** Last month whose return may carry it, `YYYY-MM`. */
  readonly lastPeriod: string;
}

/** Until when forgotten TVA may still be deducted. `invoiceDate` is `YYYY-MM-DD`. */
export function catchUpDeadline(content: RulesetContent, invoiceDate: string): CatchUpDeadline {
  const following = D(invoiceDate.slice(0, 4)).plus(1);
  const dueDay = number(content, 'g50_due_day').toFixed().padStart(2, '0');
  if (text(content, 'tva_catchup_rule') === 'DEC20_NEXT_YEAR') {
    // What is filed by 20 December is the return for November.
    return { lastDay: `${following}-12-20`, lastPeriod: `${following}-11` };
  }
  return { lastDay: `${following.plus(1)}-01-${dueDay}`, lastPeriod: `${following}-12` };
}
