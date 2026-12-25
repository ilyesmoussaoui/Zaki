import type { Cache } from '../../platform/cache/index.js';
import type { Config } from '../../platform/config/index.js';
import type { Database, PlatformTx } from '../../platform/database/index.js';
import type { ApiModule } from '../../platform/kernel/index.js';
import { createLicenseSigner, trustKeys, type LicenseSigner } from './license/license.js';
import { TRUSTED_LICENSE_KEYS } from './license/trusted-keys.js';
import type { LocalNode, PreflightCheck, TrustedClock } from './ports.js';
import { cloudProvider } from './providers/cloud.js';
import { localProvider } from './providers/local.js';
import type { EntitlementProvider } from './providers/provider.js';
import { routes } from './routes.js';
import {
  issueLicense,
  refreshLicense,
  revokeLicense,
  type IssueRequest,
} from './use-cases/issue-license.js';
import { runPreflight, type PreflightRequest } from './use-cases/preflight.js';
import { endTrials, publishSnapshot, type PublishRequest } from './use-cases/publish-snapshot.js';

interface Dependencies {
  readonly db: Database;
  readonly cache: Cache;
}

const asModule = (
  provider: EntitlementProvider,
  jobs: NonNullable<ApiModule['jobs']> = [],
): ApiModule => ({
  name: 'entitlements',
  routes,
  jobs,
  start: () => provider.start(),
  stop: () => provider.stop(),
});

/** `ZAKI_ROLE=cloud`: resolves rights, publishes them and signs licences. */
export function createCloudEntitlements(
  options: Dependencies & {
    readonly signer: LicenseSigner;
    readonly preflightChecks?: readonly PreflightCheck[];
  },
) {
  const { db, cache, signer, preflightChecks = [] } = options;
  const provider = cloudProvider(db, cache);
  return {
    module: asModule(provider, [
      {
        name: 'entitlements.end-trials',
        everySeconds: 300,
        run: async (now) => void (await endTrials(db, cache, now)),
      },
    ]),
    provider,
    publishSnapshot: (tx: PlatformTx, request: PublishRequest) =>
      publishSnapshot(cache, tx, request),
    runPreflight: (tx: PlatformTx, request: PreflightRequest) =>
      runPreflight(preflightChecks, tx, request),
    issueLicense: (tx: PlatformTx, request: IssueRequest) => issueLicense(signer, tx, request),
    revokeLicense: (tx: PlatformTx, request: Parameters<typeof revokeLicense>[2]) =>
      revokeLicense(signer, tx, request),
    refreshLicense: (tx: PlatformTx, request: Parameters<typeof refreshLicense>[2]) =>
      refreshLicense(signer, tx, request),
    /** Also a job of `module`. */
    endTrials: (now: Date) => endTrials(db, cache, now),
  };
}
export type CloudEntitlements = ReturnType<typeof createCloudEntitlements>;

/** `ZAKI_ROLE=local`: reads rights from the signed licence. */
export function createLocalEntitlements(
  options: Dependencies & {
    readonly node: LocalNode;
    readonly trustedClock: TrustedClock;
    /** Defaults to the keys shipped with this release. */
    readonly trustedKeys?: readonly string[];
  },
) {
  const keys = trustKeys(options.trustedKeys ?? TRUSTED_LICENSE_KEYS);
  if (keys.size === 0) throw new Error('This release trusts no licence key');
  const provider = localProvider({ ...options, keys });
  return {
    module: asModule(provider),
    provider,
    installLicense: (token: string, now: Date) => provider.installLicense(token, now),
  };
}
export type LocalEntitlements = ReturnType<typeof createLocalEntitlements>;

export interface EntitlementsOptions extends Dependencies {
  readonly config: Pick<Config, 'role' | 'licenseSigning'>;
  /** Cloud only: the checks exported by the modules that own the data. */
  readonly preflightChecks?: readonly PreflightCheck[];
  /** Required on a local server. */
  readonly local?: Omit<Parameters<typeof createLocalEntitlements>[0], keyof Dependencies>;
}

export interface Entitlements {
  readonly module: ApiModule;
  readonly snapshots: EntitlementProvider;
  /** What the control plane calls. Null on a local server. */
  readonly cloud: CloudEntitlements | null;
  /** Installs a licence. Null in the cloud. */
  readonly local: LocalEntitlements | null;
}

/** For app.ts. Connects to nothing: subscriptions open in `module.start`. */
export function createEntitlements(options: EntitlementsOptions): Entitlements {
  const { config, db, cache, preflightChecks = [] } = options;
  if (config.role === 'cloud') {
    if (!config.licenseSigning) throw new Error('The cloud needs a licence signing key');
    const signer = createLicenseSigner(config.licenseSigning);
    const cloud = createCloudEntitlements({ db, cache, signer, preflightChecks });
    return { module: cloud.module, snapshots: cloud.provider, cloud, local: null };
  }
  if (!options.local) throw new Error('A local server needs its node and trusted clock');
  const local = createLocalEntitlements({ db, cache, ...options.local });
  return { module: local.module, snapshots: local.provider, cloud: null, local };
}

export { configurationBasis, resolve } from './domain/resolve.js';
export type * from './domain/resolve.js';
export { diffSnapshots, effectiveSnapshot } from './domain/snapshot.js';
export type { Features, PublishedSnapshot, SnapshotDiff } from './domain/snapshot.js';
export { createLicenseSigner, readOwnLicense, trustKeys } from './license/license.js';
export type { License, LicenseSigner, TrustedKeys } from './license/license.js';
export { TRUSTED_LICENSE_KEYS } from './license/trusted-keys.js';
export type * from './ports.js';
export type { EntitlementProvider } from './providers/provider.js';
export { latestSnapshot, loadResolutionInputs } from './repository.js';
export {
  consumeQuota,
  quotaUsage,
  reconcileQuota,
  recordQuota,
  releaseQuota,
} from './use-cases/quotas.js';
export type { QuotaRequest, QuotaUse } from './use-cases/quotas.js';
export type { IssuedLicense, IssueRequest, Revocation } from './use-cases/issue-license.js';
export type { Publication, PublishRequest } from './use-cases/publish-snapshot.js';
