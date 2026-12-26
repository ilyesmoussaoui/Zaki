import type { SessionLifetime, ThrottlePolicy } from '../../auth-rbac/index.js';

export const PORTAL_COOKIE = '__Host-zaki_portal';
export const SESSION_PREFIX = 'zc1_';
/** None: the address of the link already says what it is for. */
export const INVITATION_PREFIX = '';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Clients order from their own phone, a few times a month. */
export const SESSION: SessionLifetime = {
  idleMs: 30 * DAY,
  absoluteMs: 90 * DAY,
  renewMs: 60 * MINUTE,
};
export const INVITATION_MS = 7 * DAY;

export const THROTTLES = {
  password: { scope: 'portal-password', limit: 8, windowSeconds: 600 },
  /** Failures only. Mobile networks put many people behind one address. */
  address: { scope: 'portal-address', limit: 60, windowSeconds: 600 },
  /** Nobody restocks a shop thirty times in an hour. */
  order: { scope: 'portal-order', limit: 30, windowSeconds: 3600 },
  invitation: { scope: 'portal-invitation', limit: 30, windowSeconds: 600 },
} as const satisfies Record<string, ThrottlePolicy>;
