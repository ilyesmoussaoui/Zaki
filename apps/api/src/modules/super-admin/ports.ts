import type { Cache } from '../../platform/cache/index.js';
import type { Config } from '../../platform/config/index.js';
import type { EntitlementSnapshot } from '@zaki/contracts';
import type { Database, PlatformTx } from '../../platform/database/index.js';
import type { ObjectStore } from '../../platform/storage/index.js';
import type { Auth } from '../auth-rbac/index.js';
import type { CloudEntitlements } from '../entitlements/index.js';

/** What a new company needs before its first sale: units, price tiers, a warehouse. */
export type ProvisionCompany = (
  tx: PlatformTx,
  company: {
    readonly tenantId: string;
    readonly dossierId: string;
    /** The rights the customer has now. */
    readonly snapshot: EntitlementSnapshot;
    readonly now: Date;
  },
) => Promise<void>;

export interface Deps {
  readonly config: Pick<Config, 'publicUrl' | 'cloudNode' | 'version'>;
  readonly db: Database;
  readonly cache: Cache;
  readonly store: ObjectStore;
  readonly entitlements: Pick<
    CloudEntitlements,
    'publishSnapshot' | 'runPreflight' | 'issueLicense' | 'revokeLicense'
  >;
  readonly provisionCompany: ProvisionCompany;
  readonly auth: Pick<Auth, 'provisionTenant' | 'verifyFreshTotp'>;
}
