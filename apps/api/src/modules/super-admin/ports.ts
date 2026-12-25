import type { Cache } from '../../platform/cache/index.js';
import type { Config } from '../../platform/config/index.js';
import type { Database } from '../../platform/database/index.js';
import type { Auth } from '../auth-rbac/index.js';
import type { CloudEntitlements } from '../entitlements/index.js';

export interface Deps {
  readonly config: Pick<Config, 'publicUrl' | 'cloudNode'>;
  readonly db: Database;
  readonly cache: Cache;
  readonly entitlements: Pick<
    CloudEntitlements,
    'publishSnapshot' | 'runPreflight' | 'issueLicense' | 'revokeLicense'
  >;
  readonly auth: Pick<Auth, 'provisionTenant' | 'verifyFreshTotp'>;
}
