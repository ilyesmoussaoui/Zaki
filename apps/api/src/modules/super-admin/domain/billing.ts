import { addDays, addMonths, daysBetween, type IsoDate } from './calendar.js';

export type BillingCycle = 'MONTHLY' | 'QUARTERLY' | 'SEMI_ANNUAL' | 'ANNUAL';
export type SubscriptionStatus = 'TRIALING' | 'ACTIVE' | 'PAST_DUE' | 'CANCELLED' | 'EXPIRED';
export type PaymentStatus = 'PENDING' | 'CONFIRMED' | 'REJECTED' | 'REFUNDED';

export interface Period {
  /** First day covered. */
  readonly start: IsoDate;
  /** Last day covered. */
  readonly end: IsoDate;
}

const MONTHS: Record<BillingCycle, number> = {
  MONTHLY: 1,
  QUARTERLY: 3,
  SEMI_ANNUAL: 6,
  ANNUAL: 12,
};

/**
 * The n-th billing period (0 is the first). Every period is counted from the first day of the
 * subscription, so one that starts on 31 January runs to 27 February, then to 30 March: a
 * short month never moves the following dates.
 */
export function periodAt(startedOn: IsoDate, cycle: BillingCycle, index: number): Period {
  return {
    start: addMonths(startedOn, MONTHS[cycle] * index),
    end: addDays(addMonths(startedOn, MONTHS[cycle] * (index + 1)), -1),
  };
}

/** The period that follows the one ending on `currentEnd`. */
export function nextPeriod(startedOn: IsoDate, cycle: BillingCycle, currentEnd: IsoDate): Period {
  let index = 0;
  while (periodAt(startedOn, cycle, index).end <= currentEnd) index += 1;
  // A period agreed by hand may end inside a regular one: the next then starts the day after.
  return { start: addDays(currentEnd, 1), end: periodAt(startedOn, cycle, index).end };
}

export const LIVE_SUBSCRIPTION: ReadonlySet<SubscriptionStatus> = new Set([
  'TRIALING',
  'ACTIVE',
  'PAST_DUE',
]);

const PAYMENT_TRANSITIONS: Record<PaymentStatus, readonly PaymentStatus[]> = {
  PENDING: ['CONFIRMED', 'REJECTED'],
  CONFIRMED: ['REFUNDED'],
  REJECTED: [],
  REFUNDED: [],
};

export function canMovePayment(from: PaymentStatus, to: PaymentStatus): boolean {
  return PAYMENT_TRANSITIONS[from].includes(to);
}

export interface RenewalState {
  /** Days until the paid period ends; negative once it has passed. */
  readonly daysLeft: number;
  readonly state: 'CURRENT' | 'DUE_SOON' | 'IN_GRACE' | 'GRACE_EXPIRED';
}

/**
 * Where a subscription stands today. The end of the grace period is only reported: suspending a
 * customer stops their sales, so an administrator decides it.
 */
export function renewalState(
  currentPeriodEnd: IsoDate,
  graceDays: number,
  today: IsoDate,
  noticeDays = 30,
): RenewalState {
  const daysLeft = daysBetween(today, currentPeriodEnd);
  if (daysLeft < -graceDays) return { daysLeft, state: 'GRACE_EXPIRED' };
  if (daysLeft < 0) return { daysLeft, state: 'IN_GRACE' };
  return { daysLeft, state: daysLeft <= noticeDays ? 'DUE_SOON' : 'CURRENT' };
}
