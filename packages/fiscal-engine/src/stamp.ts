import { D, Decimal, FiscalError, roundMoney, ZERO, type Amount } from './decimal.js';
import {
  byLowerBound,
  number,
  optionalNumber,
  paymentMode,
  text,
  type RulesetContent,
} from './ruleset.js';

/** What a cash receipt records and prints about its duty. */
export interface StampDuty {
  readonly base: Decimal;
  /** Started tranches. Zero when the receipt is exempt. */
  readonly tranches: Decimal;
  /** DA per tranche of the bracket reached. */
  readonly rate: Decimal;
  /** After the legal minimum, before the maximum. */
  readonly beforeCap: Decimal;
  readonly duty: Decimal;
}

const none = (base: Decimal): StampDuty => ({
  base,
  tranches: ZERO,
  rate: ZERO,
  beforeCap: ZERO,
  duty: ZERO,
});

function assertCentimes(value: Amount): Decimal {
  const amount = D(value);
  if (amount.isNeg() || !roundMoney(amount).eq(amount)) throw new FiscalError('CASH_INVALID');
  return amount;
}

/** Duty on one receipt of cash. fiscal-dz.md, section 6.2. */
export function stampDutyOnCash(content: RulesetContent, received: Amount): StampDuty {
  const cash = assertCentimes(received);
  if (cash.lte(number(content, 'stamp_exempt_up_to'))) return none(cash);
  const size = number(content, 'stamp_tranche_size');
  const tranches = (value: Decimal) => value.div(size).ceil();
  const brackets = byLowerBound(content.stampBrackets);
  // The bracket is chosen on the amount itself, and its upper bound is inclusive.
  const reached = brackets.findIndex(
    (b) => b.upperInclusive === null || cash.lte(b.upperInclusive),
  );
  const bracket = brackets[reached];
  if (!bracket) throw new FiscalError('RULESET_INCOMPLETE', { key: 'stampBrackets' });

  const method = text(content, 'stamp_method');
  let duty: Decimal;
  if (method === 'WHOLE_AMOUNT') {
    duty = tranches(cash).times(bracket.dutyPerTranche);
  } else if (method === 'MARGINAL') {
    duty = ZERO;
    let counted = ZERO;
    for (const [index, b] of brackets.slice(0, reached + 1).entries()) {
      const upTo = tranches(index === reached ? cash : D(b.upperInclusive ?? ZERO));
      duty = duty.plus(upTo.minus(counted).times(b.dutyPerTranche));
      counted = upTo;
    }
  } else {
    throw new FiscalError('RULESET_INCOMPLETE', { key: 'stamp_method' });
  }
  const beforeCap = Decimal.max(duty, number(content, 'stamp_minimum'));
  const maximum = optionalNumber(content, 'stamp_maximum');
  return {
    base: cash,
    tranches: tranches(cash),
    rate: D(bracket.dutyPerTranche),
    beforeCap,
    duty: maximum ? Decimal.min(beforeCap, maximum) : beforeCap,
  };
}

/** The same for any payment method: cheques, transfers and cards bear no duty. */
export const stampDutyFor = (content: RulesetContent, mode: string, received: Amount): StampDuty =>
  paymentMode(content, mode).isStampable
    ? stampDutyOnCash(content, received)
    : none(assertCentimes(received));

export interface CashSplit {
  /** Taken off the client's debt. */
  readonly credited: Decimal;
  readonly stamp: StampDuty;
  readonly change: Decimal;
}

/**
 * The client hands over a fixed sum, duty included (section 6.4). Finds the largest amount A
 * with A + duty(A) ≤ cash. The duty never falls when A rises, so a search by halves over
 * the centimes is exact. It stays fast for any sum and follows any bracket or cap.
 */
export function splitCash(content: RulesetContent, handedOver: Amount): CashSplit {
  const cash = assertCentimes(handedOver);
  const cost = (cents: Decimal) => {
    const stamp = stampDutyOnCash(content, cents.div(100));
    return { stamp, total: stamp.base.plus(stamp.duty) };
  };
  let low = ZERO;
  let high = cash.times(100);
  while (low.lt(high)) {
    const middle = low.plus(high).plus(1).divToInt(2);
    if (cost(middle).total.lte(cash)) low = middle;
    else high = middle.minus(1);
  }
  const best = cost(low);
  return { credited: best.stamp.base, stamp: best.stamp, change: cash.minus(best.total) };
}

/**
 * Duty given back to the client on a cash refund (section 6.5), in proportion to everything
 * refunded so far. Whether the State gives it back is another question: by default no.
 */
export function stampCredit(input: {
  readonly originalDuty: Amount;
  /** Amount of the original receipt, without duty. */
  readonly originalAmount: Amount;
  /** TTC refunded in cash against that receipt, this refund included. */
  readonly totalRefunded: Amount;
  readonly alreadyCredited: Amount;
}): Decimal {
  const original = D(input.originalAmount);
  const refunded = D(input.totalRefunded);
  if (original.lte(0)) throw new FiscalError('CASH_INVALID');
  if (refunded.gt(original)) throw new FiscalError('REFUND_ABOVE_RECEIPT');
  return roundMoney(D(input.originalDuty).times(refunded).div(original)).minus(
    input.alreadyCredited,
  );
}
