import { createHash, randomBytes } from 'node:crypto';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

export interface SessionLifetime {
  /** Ends after this long without a request. */
  readonly idleMs: number;
  /** Ends after this long whatever happens. */
  readonly absoluteMs: number;
  /** The expiry is rewritten only when it would move by more than this, to spare the database. */
  readonly renewMs: number;
}

/** One working day idle, one week in total: a counter is not asked for a password at rush hour. */
export const TENANT_SESSION: SessionLifetime = {
  idleMs: 12 * HOUR,
  absoluteMs: 7 * 24 * HOUR,
  renewMs: 10 * MINUTE,
};

export const PLATFORM_SESSION: SessionLifetime = {
  idleMs: 30 * MINUTE,
  absoluteMs: 10 * HOUR,
  renewMs: MINUTE,
};

/** Finished sessions are kept this long, for questions such as "who was connected?". */
export const KEEP_ENDED_MS = 30 * 24 * HOUR;

export function firstExpiry(now: Date, life: SessionLifetime): Date {
  return new Date(now.getTime() + Math.min(life.idleMs, life.absoluteMs));
}

/** The new expiry, or null when it is not worth a write. */
export function renewedExpiry(
  session: { createdAt: Date; expiresAt: Date },
  now: Date,
  life: SessionLifetime,
): Date | null {
  const end = Math.min(now.getTime() + life.idleMs, session.createdAt.getTime() + life.absoluteMs);
  return end - session.expiresAt.getTime() >= life.renewMs ? new Date(end) : null;
}

const TENANT_PREFIX = 'zs1_';
const PLATFORM_PREFIX = 'zp1_';
const IMPERSONATION_PREFIX = 'zi1_';
const SECRET_BYTES = 32;

export interface IssuedToken {
  /** Sent to the browser once. Never stored, never logged. */
  readonly token: string;
  readonly hash: string;
}

/** The secret has 256 random bits, so a plain SHA-256 is enough: there is nothing to guess. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * The tenant id travels inside the token because row-level security hides every session until a
 * tenant is set. It is not trusted: the hash covers it, and a changed id finds no session.
 */
export function issueTenantToken(tenantId: string): IssuedToken {
  const tenant = Buffer.from(tenantId.replaceAll('-', ''), 'hex').toString('base64url');
  const token = `${TENANT_PREFIX}${tenant}.${randomBytes(SECRET_BYTES).toString('base64url')}`;
  return { token, hash: hashToken(token) };
}

export function issuePlatformToken(): IssuedToken {
  const token = `${PLATFORM_PREFIX}${randomBytes(SECRET_BYTES).toString('base64url')}`;
  return { token, hash: hashToken(token) };
}

/** A support session. The super-admin module stores it; this one only recognises it. */
export function issueImpersonationToken(): IssuedToken {
  const token = `${IMPERSONATION_PREFIX}${randomBytes(SECRET_BYTES).toString('base64url')}`;
  return { token, hash: hashToken(token) };
}

export type ParsedToken =
  | { readonly kind: 'tenant'; readonly tenantId: string; readonly hash: string }
  | { readonly kind: 'impersonation'; readonly hash: string };

export function parseTenantToken(token: string): ParsedToken | null {
  if (/^zi1_[\w-]{43}$/.test(token)) return { kind: 'impersonation', hash: hashToken(token) };
  const match = /^zs1_([\w-]{22})\.[\w-]{43}$/.exec(token);
  if (match?.[1] === undefined) return null;
  const hex = Buffer.from(match[1], 'base64url').toString('hex');
  const tenantId = hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
  return { kind: 'tenant', tenantId, hash: hashToken(token) };
}

export function parsePlatformToken(token: string): { readonly hash: string } | null {
  return /^zp1_[\w-]{43}$/.test(token) ? { hash: hashToken(token) } : null;
}
