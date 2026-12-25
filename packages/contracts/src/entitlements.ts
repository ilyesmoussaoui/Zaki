import { z } from 'zod';
import { instant, uuid } from './primitives.js';
import { FLAG_KEYS, MODULE_KEYS, QUOTA_KEYS, type FlagKey, type ModuleKey } from './registry.js';

export const moduleKey = z.enum(MODULE_KEYS);
export const flagKey = z.enum(FLAG_KEYS);
export const quotaKey = z.enum(QUOTA_KEYS);
export const lifecycle = z.enum(['ACTIVE', 'READ_ONLY', 'ARCHIVED']);
export type Lifecycle = z.infer<typeof lifecycle>;
export const overrideState = z.enum(['INHERIT', 'ON', 'OFF']);
/** Null means unlimited. */
export const quotaLimit = z.int().nonnegative().nullable();

/**
 * Where a local server stands with its licence. LAPSED and MISSING make the tenant READ_ONLY.
 * `clockBehind` means the system clock is earlier than the server's own last record.
 */
export const licenseStatus = z.object({
  state: z.enum(['VALID', 'GRACE', 'LAPSED', 'MISSING']),
  expiresAt: instant.nullable(),
  graceEndsAt: instant.nullable(),
  clockBehind: z.boolean(),
});
export type LicenseStatus = z.infer<typeof licenseStatus>;

/**
 * The resolved rights of one tenant. Guards and screens read this and nothing else.
 * Every key is present, so a missing key is a bug and never means "off".
 */
export const entitlementSnapshot = z.object({
  tenantId: uuid,
  version: z.int().positive(),
  /** Opaque. Changes with the version, and also when a trial or a licence ends. */
  revision: z.string(),
  lifecycle,
  preset: z.string().nullable(),
  modules: z.record(moduleKey, z.boolean()),
  flags: z.record(flagKey, z.boolean()),
  quotas: z.record(quotaKey, quotaLimit),
  /** Present on local servers only. */
  license: licenseStatus.optional(),
  resolvedAt: instant,
});
export type EntitlementSnapshot = z.infer<typeof entitlementSnapshot>;

/** What a feature needs. With several conditions, all must hold. */
export interface Gate {
  readonly module?: ModuleKey;
  readonly flag?: FlagKey;
}

export function isOpen(gate: Gate | undefined, snapshot: EntitlementSnapshot): boolean {
  if (!gate) return true;
  if (gate.module && !snapshot.modules[gate.module]) return false;
  if (gate.flag && !snapshot.flags[gate.flag]) return false;
  return true;
}

/**
 * Features as they are stored and signed. Keys are plain strings on purpose: a local server may
 * read a licence written by an older or a newer release.
 */
export const storedFeatures = z.object({
  modules: z.record(z.string(), z.boolean()),
  flags: z.record(z.string(), z.boolean()),
  quotas: z.record(z.string(), quotaLimit),
});
export type StoredFeatures = z.infer<typeof storedFeatures>;
/** What applies from the end of each trial, in order, so that a server offline ends it on time. */
export const storedSchedule = z.array(storedFeatures.extend({ from: instant }));
export type StoredSchedule = z.infer<typeof storedSchedule>;

/** Claims of license.jwt: SPEC.md, section 5.6. */
export const licenseClaims = z.object({
  iss: z.string(),
  sub: uuid,
  jti: z.string().min(1),
  iat: z.int(),
  nbf: z.int(),
  exp: z.int(),
  /** SHA-256 of the server's public key. */
  node: z.string().regex(/^[0-9a-f]{64}$/),
  ent: storedFeatures.extend({
    version: z.int().positive(),
    lifecycle,
    preset: z.string().nullable(),
    schedule: storedSchedule,
  }),
  grace_days: z.int().min(0).max(90),
  /** Left behind by a revocation: this server stays read-only until an operator issues again. */
  restricted: z.boolean(),
});
export type LicenseClaims = z.infer<typeof licenseClaims>;

/** The answer of a module's preflightDisable(). */
export const preflightIssue = z.object({
  module: moduleKey,
  /** Translation key, for example `preflight.cash_van_dsd.open_tour`. */
  code: z.string(),
  count: z.int().nonnegative(),
});
export type PreflightIssue = z.infer<typeof preflightIssue>;
export const preflightResult = z.object({
  blockers: z.array(preflightIssue),
  warnings: z.array(preflightIssue),
});
export type PreflightResult = z.infer<typeof preflightResult>;
