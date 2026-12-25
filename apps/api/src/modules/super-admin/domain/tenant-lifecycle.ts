import type { IsoDate } from './calendar.js';
import type { SubscriptionStatus } from './billing.js';

export type TenantStatus = 'PROSPECT' | 'TRIAL' | 'ACTIVE' | 'PAST_DUE' | 'SUSPENDED' | 'ARCHIVED';

export type TenantAction =
  'START_TRIAL' | 'ACTIVATE' | 'MARK_PAST_DUE' | 'SUSPEND' | 'REACTIVATE' | 'ARCHIVE';

const ALLOWED_FROM: Record<TenantAction, readonly TenantStatus[]> = {
  START_TRIAL: ['PROSPECT'],
  ACTIVATE: ['PROSPECT', 'TRIAL', 'PAST_DUE'],
  MARK_PAST_DUE: ['TRIAL', 'ACTIVE'],
  SUSPEND: ['TRIAL', 'ACTIVE', 'PAST_DUE'],
  REACTIVATE: ['SUSPENDED', 'ARCHIVED'],
  // Archiving goes through a suspension, so a working customer is never archived by one click.
  ARCHIVE: ['PROSPECT', 'SUSPENDED'],
};

export function canApply(action: TenantAction, from: TenantStatus): boolean {
  return ALLOWED_FROM[action].includes(from);
}

/** The buttons an administrator sees. Trials and unpaid periods end by themselves. */
export function actionsFrom(
  status: TenantStatus,
): ('OPEN' | 'SUSPEND' | 'REACTIVATE' | 'ARCHIVE')[] {
  const manual = (['SUSPEND', 'REACTIVATE', 'ARCHIVE'] as const).filter((a) => canApply(a, status));
  return status === 'PROSPECT' ? ['OPEN', ...manual] : manual;
}

/** The status a customer returns to. Reactivating does not hide an unpaid subscription. */
export function statusAfterReactivation(input: {
  subscription: { status: SubscriptionStatus; currentPeriodEnd: IsoDate } | null;
  trialEndsOn: IsoDate | null;
  today: IsoDate;
}): Extract<TenantStatus, 'TRIAL' | 'ACTIVE' | 'PAST_DUE'> {
  const { subscription, trialEndsOn, today } = input;
  if (subscription && subscription.status !== 'TRIALING') {
    return subscription.currentPeriodEnd >= today ? 'ACTIVE' : 'PAST_DUE';
  }
  return trialEndsOn !== null && trialEndsOn >= today ? 'TRIAL' : 'PAST_DUE';
}
