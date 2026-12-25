import { createHash, createPublicKey, type KeyObject } from 'node:crypto';
import {
  licenseClaims,
  type LicenseClaims,
  type LicenseStatus,
  type Lifecycle,
} from '@zaki/contracts';
import { compactVerify, decodeJwt, errors, SignJWT } from 'jose';
import {
  fromStored,
  fromStoredSchedule,
  toStored,
  toStoredSchedule,
  type PublishedSnapshot,
} from '../domain/snapshot.js';

export const LICENSE_ISSUER = 'zaki-control-plane';
export const LICENSE_TYPE = 'zaki-license+jwt';
const ALGORITHM = 'EdDSA';
const DAY_MS = 86_400_000;
/** Two honest clocks can differ by this much. */
const CLOCK_TOLERANCE_MS = 5 * 60_000;

/** The content of a license.jwt, with real dates. */
export interface License {
  readonly serial: string;
  readonly nodeFingerprint: string;
  readonly issuedAt: Date;
  readonly expiresAt: Date;
  readonly graceDays: number;
  /** Read-only after a revocation, until an operator issues a new licence. */
  readonly restricted: boolean;
  readonly snapshot: PublishedSnapshot;
}

export interface LicenseSigner {
  /** `kid` in the token, derived from the public key. */
  readonly keyId: string;
  readonly publicKeyPem: string;
  sign(license: License): Promise<string>;
}

/** Lives in the control plane only: a local server refuses to start with the private key. */
export function createLicenseSigner(key: {
  readonly privateKey: KeyObject;
  readonly publicKeyPem: string;
}): LicenseSigner {
  const keyId = keyIdOf(key.publicKeyPem);
  return {
    keyId,
    publicKeyPem: key.publicKeyPem,
    sign: (license) =>
      new SignJWT({
        node: license.nodeFingerprint,
        grace_days: license.graceDays,
        restricted: license.restricted,
        ent: {
          version: license.snapshot.version,
          lifecycle: license.snapshot.lifecycle,
          preset: license.snapshot.preset,
          ...toStored(license.snapshot),
          schedule: toStoredSchedule(license.snapshot.schedule),
        },
      })
        .setProtectedHeader({ alg: ALGORITHM, typ: LICENSE_TYPE, kid: keyId })
        .setIssuer(LICENSE_ISSUER)
        .setSubject(license.snapshot.tenantId)
        .setJti(license.serial)
        .setIssuedAt(seconds(license.issuedAt))
        .setNotBefore(seconds(license.issuedAt))
        .setExpirationTime(seconds(license.expiresAt))
        .sign(key.privateKey),
  };
}

/** Public keys by `kid`. Several can be trusted at once, so a key is replaced without a break. */
export type TrustedKeys = ReadonlyMap<string, KeyObject>;

export function trustKeys(publicKeyPems: readonly string[]): TrustedKeys {
  return new Map(publicKeyPems.map((pem) => [keyIdOf(pem), createPublicKey(pem)]));
}

export type LicenseRejection =
  'malformed' | 'unknown_key' | 'bad_signature' | 'other_tenant' | 'other_server';

export type LicenseCheck =
  | { readonly ok: true; readonly license: License; readonly keyId: string }
  | { readonly ok: false; readonly reason: LicenseRejection };

/**
 * Checks who signed a licence and for whom. It does not look at dates: an expired licence is still
 * genuine, and `licenseStatus` decides what it allows.
 */
export async function verifyLicense(
  token: string,
  expected: { keys: TrustedKeys; tenantId: string; nodeFingerprint: string },
): Promise<LicenseCheck> {
  let claims: LicenseClaims | null;
  let keyId: string;
  try {
    const verified = await compactVerify(
      token,
      (header) => {
        const key = expected.keys.get(header.kid ?? '');
        if (!key) throw new UnknownKeyError();
        return key;
      },
      // Pinned: the algorithm named in the token is never trusted.
      { algorithms: [ALGORITHM] },
    );
    if (verified.protectedHeader.typ !== LICENSE_TYPE) return { ok: false, reason: 'malformed' };
    keyId = verified.protectedHeader.kid ?? '';
    claims = parseClaims(decodeJwt(token));
  } catch (error) {
    if (error instanceof UnknownKeyError) return { ok: false, reason: 'unknown_key' };
    if (error instanceof errors.JWSSignatureVerificationFailed) {
      return { ok: false, reason: 'bad_signature' };
    }
    if (error instanceof errors.JOSEError || error instanceof TypeError) {
      return { ok: false, reason: 'malformed' };
    }
    throw error;
  }
  if (!claims) return { ok: false, reason: 'malformed' };
  if (claims.sub !== expected.tenantId) return { ok: false, reason: 'other_tenant' };
  if (claims.node !== expected.nodeFingerprint) return { ok: false, reason: 'other_server' };
  return { ok: true, license: fromClaims(claims), keyId };
}

/** Reads a token from our own database without checking it. Never use it on a token received. */
export function readOwnLicense(token: string): License {
  const claims = parseClaims(decodeJwt(token));
  if (!claims) throw new Error('A stored licence cannot be read');
  return fromClaims(claims);
}

/**
 * Where a licence stands at `now`. `lastRecordedAt` is the latest instant this server is known to
 * have reached. Turning the clock back therefore never extends a licence, and is reported.
 */
export function licenseStatus(
  license: License | null,
  now: Date,
  lastRecordedAt: Date | null,
): LicenseStatus {
  // The issue date was set by the control plane, so it is a second witness of the real time.
  const reached = Math.max(lastRecordedAt?.getTime() ?? 0, license?.issuedAt.getTime() ?? 0);
  const clockBehind = now.getTime() < reached - CLOCK_TOLERANCE_MS;
  if (!license) return { state: 'MISSING', expiresAt: null, graceEndsAt: null, clockBehind };
  const time = Math.max(now.getTime(), reached);
  const expiry = license.expiresAt.getTime();
  const graceEnd = expiry + license.graceDays * DAY_MS;
  return {
    state: time < expiry ? 'VALID' : time < graceEnd ? 'GRACE' : 'LAPSED',
    expiresAt: license.expiresAt.toISOString(),
    graceEndsAt: new Date(graceEnd).toISOString(),
    clockBehind,
  };
}

/** The clock of this server is so far behind that the licence seems to come from the future. */
export function startsLater(license: License, now: Date): boolean {
  return license.issuedAt.getTime() > now.getTime() + CLOCK_TOLERANCE_MS;
}

/** An old file cannot bring back rights that were withdrawn since. */
export function supersedes(candidate: License, current: License): boolean {
  if (candidate.snapshot.version !== current.snapshot.version) {
    return candidate.snapshot.version > current.snapshot.version;
  }
  return candidate.issuedAt.getTime() > current.issuedAt.getTime();
}

/**
 * SHA-256 of the DER key, so it does not depend on how the text is written: PEM, or the 32 raw
 * bytes in base64url that devices sign in with.
 */
export function keyFingerprint(publicKey: string): string {
  const key = /^[A-Za-z0-9_-]{43}$/.test(publicKey)
    ? createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: publicKey }, format: 'jwk' })
    : createPublicKey(publicKey);
  const der = key.export({ type: 'spki', format: 'der' });
  return createHash('sha256').update(der).digest('hex');
}

function keyIdOf(publicKeyPem: string): string {
  return keyFingerprint(publicKeyPem).slice(0, 16);
}

/** READ_ONLY for a restricted licence, unless the tenant has even fewer rights. */
export function licensedLifecycle(lifecycle: Lifecycle, restricted: boolean): Lifecycle {
  return restricted && lifecycle === 'ACTIVE' ? 'READ_ONLY' : lifecycle;
}

function parseClaims(payload: unknown): LicenseClaims | null {
  const parsed = licenseClaims.safeParse(payload);
  return parsed.success && parsed.data.iss === LICENSE_ISSUER ? parsed.data : null;
}

function fromClaims(claims: LicenseClaims): License {
  const issuedAt = new Date(claims.iat * 1000);
  return {
    serial: claims.jti,
    nodeFingerprint: claims.node,
    issuedAt,
    expiresAt: new Date(claims.exp * 1000),
    graceDays: claims.grace_days,
    restricted: claims.restricted,
    snapshot: {
      tenantId: claims.sub,
      version: claims.ent.version,
      lifecycle: claims.ent.lifecycle,
      preset: claims.ent.preset,
      ...fromStored(claims.ent),
      schedule: fromStoredSchedule(claims.ent.schedule),
      resolvedAt: issuedAt,
    },
  };
}

class UnknownKeyError extends Error {}

const seconds = (date: Date): number => Math.floor(date.getTime() / 1000);
