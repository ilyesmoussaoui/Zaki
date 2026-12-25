import { FLAG_KEYS, MODULE_KEYS, MODULES, QUOTA_KEYS, type LicenseStatus } from '@zaki/contracts';
import type { Cache } from '../../../platform/cache/index.js';
import type { Database } from '../../../platform/database/index.js';
import { AppError } from '../../../platform/kernel/index.js';
import { effectiveSnapshot, fill, sha256, type PublishedSnapshot } from '../domain/snapshot.js';
import {
  keyFingerprint,
  licenseStatus,
  startsLater,
  supersedes,
  verifyLicense,
  type License,
  type TrustedKeys,
} from '../license/license.js';
import type { LocalNode, TrustedClock } from '../ports.js';
import { insertLicense, insertSnapshot, snapshotByVersion, storedTokens } from '../repository.js';
import { announceChange } from './channel.js';
import type { EntitlementProvider } from './provider.js';
import { SnapshotCache } from './snapshot-cache.js';

export interface LocalProviderOptions {
  readonly db: Database;
  readonly cache: Cache;
  readonly node: LocalNode;
  readonly keys: TrustedKeys;
  readonly trustedClock: TrustedClock;
}

export interface LocalProvider extends EntitlementProvider {
  /** Accepts a licence from the cloud or from a USB key. Returns its status. */
  installLicense(token: string, now: Date): Promise<LicenseStatus>;
}

interface Known {
  readonly license: License | null;
  readonly lastRecordedAt: Date | null;
}

/**
 * On a customer's server the signed licence is the truth. The database only stores the token, and
 * its signature is checked at every read, so editing the tables changes nothing.
 */
export function localProvider(options: LocalProviderOptions): LocalProvider {
  const { db, cache, node, keys, trustedClock } = options;
  const expected = {
    keys,
    tenantId: node.tenantId,
    nodeFingerprint: keyFingerprint(node.publicKeyPem),
  };

  const loadBest = async (): Promise<License | null> => {
    const tokens = await db.withTenant({ tenantId: node.tenantId }, (tx) =>
      storedTokens(tx, node.tenantId, 10),
    );
    const checks = await Promise.all(tokens.map((token) => verifyLicense(token, expected)));
    return checks.reduce<License | null>(
      (best, check) =>
        check.ok && (!best || supersedes(check.license, best)) ? check.license : best,
      null,
    );
  };
  const copies = new SnapshotCache<Known>({
    load: async (tenantId) => {
      const [license, lastRecordedAt] = await Promise.all([
        loadBest(),
        trustedClock.lastRecordedAt(tenantId),
      ]);
      return { license, lastRecordedAt };
    },
  });
  const known = (tenantId: string): Promise<Known> => {
    if (tenantId !== node.tenantId) throw new AppError('resource.not_found');
    return copies.get(tenantId);
  };

  let stopListening: (() => Promise<void>) | undefined;
  return {
    async current(tenantId, now) {
      const { license, lastRecordedAt } = await known(tenantId);
      return effectiveSnapshot(
        license?.snapshot ?? withoutLicense(tenantId, now),
        now,
        licenseStatus(license, now, lastRecordedAt),
      );
    },

    async assertClock(tenantId, now) {
      const { license } = await known(tenantId);
      // Read again, not from the copy: the previous invoice may be one second old.
      const lastRecordedAt = await trustedClock.lastRecordedAt(tenantId);
      if (licenseStatus(license, now, lastRecordedAt).clockBehind) {
        throw new AppError('license.clock_rollback', {
          params: { lastRecordedAt: lastRecordedAt?.toISOString() ?? null },
        });
      }
    },

    async installLicense(token, now) {
      const trimmed = token.trim();
      const check = await verifyLicense(trimmed, expected);
      if (!check.ok) throw invalid(check.reason);
      const { license, keyId } = check;
      if (startsLater(license, now)) throw invalid('not_yet_valid');
      const current = await loadBest();
      if (current?.serial !== license.serial) {
        if (current && !supersedes(license, current)) throw invalid('outdated');
        await store(db, trimmed, license, keyId, keys);
      }
      await announceChange(cache, node.tenantId);
      copies.invalidate(node.tenantId);
      return licenseStatus(license, now, await trustedClock.lastRecordedAt(node.tenantId));
    },

    start: async () => {
      stopListening = await copies.listen(cache);
    },
    stop: async () => {
      await stopListening?.();
    },
  };
}

const invalid = (reason: string) => new AppError('license.invalid', { params: { reason } });

async function store(
  db: Database,
  token: string,
  license: License,
  keyId: string,
  keys: TrustedKeys,
): Promise<void> {
  const { tenantId } = license.snapshot;
  const publicKeyPem = keys.get(keyId)?.export({ type: 'spki', format: 'pem' }).toString();
  if (!publicKeyPem) throw invalid('unknown_key');
  await db.withPlatform(async (tx) => {
    const { snapshot } = license;
    // After a revocation, two licences share one version.
    const row =
      (await snapshotByVersion(tx, tenantId, snapshot.version)) ??
      (await insertSnapshot(tx, snapshot, 'license_installed'));
    await insertLicense(tx, {
      tenantId,
      snapshotId: row.id,
      keyId,
      publicKeyPem,
      serial: license.serial,
      token,
      tokenHash: sha256(token),
      issuedAt: license.issuedAt,
      expiresAt: license.expiresAt,
      graceDays: license.graceDays,
      issuedById: null,
    });
  });
}

/**
 * A server without a valid licence opens every module for reading. It gains nothing by it, since
 * the status makes it READ_ONLY, and the customer can still reach and export all legal records.
 */
function withoutLicense(tenantId: string, now: Date): PublishedSnapshot {
  return {
    tenantId,
    version: 1,
    lifecycle: 'ACTIVE',
    preset: null,
    modules: fill(MODULE_KEYS, (key) => MODULES[key].availability === 'GA'),
    flags: fill(FLAG_KEYS, () => false),
    quotas: fill(QUOTA_KEYS, () => null),
    schedule: [],
    resolvedAt: now,
  };
}
