import { D, roundMoney, sum, ZERO, type Decimal } from '@zaki/fiscal-engine';
import type { CommissionFigures } from '../../sales-wholesale/index.js';
import type { CustomerMatch } from '../../partners/index.js';
import type { IsoDate } from './month.js';
import type { Basis, Terms } from './scale.js';

/** Money that reached, or left, one document. */
export interface Flow {
  readonly allocationId: string;
  readonly documentId: string;
  /** Signed. */
  readonly amount: Decimal;
  /** The day the money was really there. Null: a check that the bank has not paid. */
  readonly on: IsoDate | null;
}

/**
 * Reads a match as movements of money between documents:
 * - a payment settles a facture: money comes in;
 * - an avoir settles the facture it corrects: no money moves, the client simply owes less;
 * - an avoir settles another facture: money the client had already paid moves from the first
 *   document to the second;
 * - an avoir is refunded: money goes out.
 * So what all documents hold together is always what the company really collected.
 */
export function flowsOf(
  match: CustomerMatch,
  figures: ReadonlyMap<string, CommissionFigures>,
  collectedOn: ReadonlyMap<string, IsoDate | null>,
): Flow[] {
  const { debit, credit } = match;
  const amount = D(match.amount);
  const flow = (documentId: string, signed: Decimal, on: IsoDate | null): Flow => ({
    allocationId: match.id,
    documentId,
    amount: signed,
    on: on && later(on, match.date),
  });
  if (credit.kind === 'PAYMENT' && credit.paymentId) {
    if (debit.kind !== 'FACTURE' || !debit.salesDocumentId) return [];
    return [flow(debit.salesDocumentId, amount, collectedOn.get(credit.paymentId) ?? null)];
  }
  if (credit.kind !== 'AVOIR' || !credit.salesDocumentId) return [];
  const out = flow(credit.salesDocumentId, amount.neg(), match.date);
  if (debit.kind === 'REFUND') return [out];
  if (debit.kind !== 'FACTURE' || !debit.salesDocumentId) return [];
  if (figures.get(credit.salesDocumentId)?.correctsId === debit.salesDocumentId) return [];
  return [out, flow(debit.salesDocumentId, amount, match.date)];
}

const later = (a: IsoDate, b: IsoDate): IsoDate => (a > b ? a : b);

/** The part of a flow that counts in one scale of a plan. */
export interface Share {
  readonly familyId: string | null;
  /** TVA included, without the deposit on crates. */
  readonly collected: Decimal;
  readonly base: Decimal;
}

function wholeOf(basis: Basis, f: CommissionFigures): string | null {
  if (basis === 'COLLECTED_AMOUNT') return f.totalTtc;
  return basis === 'COLLECTED_HT' ? f.totalHt : f.margin;
}

/**
 * Splits money between the scales of a plan, in proportion to the document. Null when the
 * margin is not known yet. `ladderOf` answers `undefined` for a product no scale covers.
 */
export function sharesOf(
  amount: Decimal,
  document: CommissionFigures,
  terms: Terms,
  ladderOf: (productId: string | null) => string | null | undefined,
): Share[] | null {
  const whole = wholeOf(terms.basis, document);
  if (whole === null) return null;
  const owed = D(document.totalTtc).plus(document.packagingDeposit);
  if (owed.isZero()) return [];
  const collected = roundMoney(amount.times(document.totalTtc).div(owed));
  const base = roundMoney(amount.times(whole).div(owed));

  const weights = new Map<string | null | undefined, Decimal>();
  for (const { productId, ht } of document.products) {
    const ladder = ladderOf(productId);
    weights.set(ladder, (weights.get(ladder) ?? ZERO).plus(ht));
  }
  const total = sum(weights.values());
  if (total.isZero()) return [];
  const parts = [...weights].map(([ladder, weight]) => ({
    ladder,
    collected: roundMoney(collected.times(weight).div(total)),
    base: roundMoney(base.times(weight).div(total)),
  }));
  // The last part takes the rest, so the parts always add up to the whole.
  const last = parts.at(-1);
  if (last) {
    const others = parts.slice(0, -1);
    last.collected = collected.minus(sum(others.map((p) => p.collected)));
    last.base = base.minus(sum(others.map((p) => p.base)));
  }
  return parts.flatMap(({ ladder, ...share }) =>
    ladder === undefined ? [] : [{ familyId: ladder, ...share }],
  );
}
