/** A recorded check of an identifier on an official site (art. 183 ter CIDTA). */
export interface Check {
  readonly kind: string;
  readonly checkedValue: string;
  readonly status: 'PENDING' | 'VERIFIED' | 'INVALID' | 'EXPIRED';
  readonly checkedAt: Date;
}
export type VerificationState = 'UNVERIFIED' | 'VERIFIED' | 'STALE' | 'INVALID';

/** A check older than this is stale. */
export function oneYearBefore(now: Date): Date {
  const limit = new Date(now);
  limit.setUTCFullYear(limit.getUTCFullYear() - 1);
  return limit;
}

/**
 * Derived, never stored: a check speaks for the number that was checked. When the number on file
 * changes, no check matches it and the client is unverified again without anyone resetting it.
 */
export function verificationState(
  checks: readonly Check[],
  kind: string,
  value: string | null,
  now: Date,
): VerificationState {
  if (!value) return 'UNVERIFIED';
  const [latest] = checks
    .filter((c) => c.kind === kind && c.checkedValue === value && c.status !== 'PENDING')
    .sort((a, b) => b.checkedAt.getTime() - a.checkedAt.getTime());
  if (!latest) return 'UNVERIFIED';
  if (latest.status === 'INVALID') return 'INVALID';
  if (latest.status === 'EXPIRED') return 'STALE';
  return latest.checkedAt < oneYearBefore(now) ? 'STALE' : 'VERIFIED';
}

/**
 * Whether `require_client_rc_nif_verified` lets a sale through. An old check passes with a
 * warning: the law asks for a check before the sale, not for one every year.
 */
export const isAcceptable = (state: VerificationState): boolean =>
  state === 'VERIFIED' || state === 'STALE';
