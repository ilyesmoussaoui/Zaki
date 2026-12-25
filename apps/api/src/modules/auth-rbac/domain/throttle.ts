import { isIPv6 } from 'node:net';

const MINUTE = 60;

export interface ThrottlePolicy {
  readonly scope: string;
  /** Attempts allowed in one window. */
  readonly limit: number;
  readonly windowSeconds: number;
}

/**
 * Accounts are slowed, never locked for good: a permanent lock would let anyone who knows a
 * username stop a shop from working.
 */
export const THROTTLES = {
  password: { scope: 'password', limit: 8, windowSeconds: 10 * MINUTE },
  /** Failures only. A whole office shares one address, so this one is generous. */
  address: { scope: 'address', limit: 60, windowSeconds: 10 * MINUTE },
  pin: { scope: 'pin', limit: 5, windowSeconds: 15 * MINUTE },
  /** Per person asking: one cashier cannot try the PIN of every supervisor in turn. */
  pinRequester: { scope: 'pin-requester', limit: 10, windowSeconds: 15 * MINUTE },
  totp: { scope: 'totp', limit: 5, windowSeconds: 15 * MINUTE },
} as const satisfies Record<string, ThrottlePolicy>;

/** Fixed windows, so the caller can be told exactly how long to wait. */
export function throttleWindow(
  policy: ThrottlePolicy,
  now: Date,
): { readonly index: number; readonly retryAfterSeconds: number } {
  const seconds = Math.floor(now.getTime() / 1000);
  const index = Math.floor(seconds / policy.windowSeconds);
  return { index, retryAfterSeconds: (index + 1) * policy.windowSeconds - seconds };
}

/** One IPv6 customer owns a whole /64 and could use a new address for every attempt. */
export function addressBucket(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped?.[1] !== undefined) return mapped[1];
  if (!isIPv6(ip)) return ip;
  const [head = '', tail] = ip.toLowerCase().split('%')[0]?.split('::') ?? [];
  const left = head === '' ? [] : head.split(':');
  const right = tail === undefined || tail === '' ? [] : tail.split(':');
  const missing = Math.max(0, 8 - left.length - right.length);
  const groups =
    tail === undefined ? left : [...left, ...Array<string>(missing).fill('0'), ...right];
  return groups
    .slice(0, 4)
    .map((group) => group.replace(/^0+(?=.)/, ''))
    .join(':');
}
