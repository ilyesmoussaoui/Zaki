import { D, max, text4, ZERO, type Money } from './money.js';

/** The figures kept in `partner_balances`, under one row lock. */
export interface Balance {
  /** Sum of the ledger. Negative when we owe the client. */
  readonly balance: Money;
  readonly uninvoiced: Money;
  readonly checks: Money;
}
export const NO_BALANCE: Balance = { balance: ZERO, uninvoiced: ZERO, checks: ZERO };

export interface CreditTerms {
  readonly creditLimit: Money;
  readonly creditPolicy: 'INHERIT' | 'WARN' | 'BLOCK' | 'UNLIMITED';
}

/** SPEC.md, section 6.4. A check that was received still counts until the bank pays it. */
export const exposureOf = (b: Balance): Money => b.balance.plus(b.uninvoiced).plus(b.checks);

/** The client's own policy, or the company's rule when the client follows it. */
export function effectivePolicy(
  terms: CreditTerms,
  hardBlock: boolean,
): 'WARN' | 'BLOCK' | 'UNLIMITED' {
  if (terms.creditPolicy !== 'INHERIT') return terms.creditPolicy;
  return hardBlock ? 'BLOCK' : 'WARN';
}

export function exposureView(b: Balance, terms: CreditTerms) {
  const total = exposureOf(b);
  const limit = terms.creditPolicy === 'UNLIMITED' ? null : terms.creditLimit;
  return {
    limit: limit && text4(limit),
    balance: text4(b.balance),
    uninvoiced: text4(b.uninvoiced),
    checks: text4(b.checks),
    total: text4(total),
    available: limit && text4(limit.minus(total)),
  };
}

export interface CreditDecision {
  readonly before: Money;
  readonly after: Money;
  readonly isExceeded: boolean;
  readonly policy: 'WARN' | 'BLOCK' | 'UNLIMITED';
}

/**
 * `added` is what this document puts at risk: its TTC, less what was already counted as an
 * uninvoiced delivery, less what the client pays at once. A sale that adds nothing is never
 * refused, even to a client who is already above the ceiling.
 */
export function decideCredit(
  balance: Balance,
  terms: CreditTerms,
  added: Money,
  hardBlock: boolean,
): CreditDecision {
  const before = exposureOf(balance);
  const after = before.plus(added);
  const policy = effectivePolicy(terms, hardBlock);
  return {
    before,
    after,
    policy,
    isExceeded: policy !== 'UNLIMITED' && added.gt(ZERO) && after.gt(terms.creditLimit),
  };
}

export const atLeastZero = (value: Money): Money => max(value, D('0'));
