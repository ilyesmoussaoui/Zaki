import { PERMISSIONS } from '@zaki/contracts';
import type { Config } from '../../platform/config/index.js';
import type { PlatformTx } from '../../platform/database/index.js';
import type { ApiModule, SessionReader } from '../../platform/kernel/index.js';
import { Argon2Hasher } from './crypto/hasher.js';
import type { AuthDeps } from './ports.js';
import { platformRoutes, tenantRoutes } from './routes.js';
import {
  PLATFORM_COOKIE,
  readPlatformSession,
  verifyFreshTotp,
} from './use-cases/platform-session.js';
import { restorePlatformOwner } from './use-cases/platform-users.js';
import { provisionTenant, type NewTenantOwner } from './use-cases/provision-tenant.js';
import { readTenantSession, TENANT_COOKIE } from './use-cases/session.js';

export type { ImpersonationPort, UserQuotaPort } from './ports.js';
export type { NewTenantOwner } from './use-cases/provision-tenant.js';
export { requirePermissionOrApproval, type ApprovableAction } from './use-cases/approvals.js';
export {
  firstExpiry,
  issueImpersonationToken,
  issueScopedToken,
  KEEP_ENDED_MS,
  parseScopedToken,
  renewedExpiry,
  type SessionLifetime,
} from './domain/session.js';
export { AttemptLimiter } from './attempt-limiter.js';
export { addressBucket, type ThrottlePolicy } from './domain/throttle.js';
export { normalizeSecret, passwordWeakness } from './domain/secrets-policy.js';
export { Argon2Hasher, type Hasher } from './crypto/hasher.js';
export { countActiveUsers, currentAccess, userNames } from './repository.js';
export { TENANT_COOKIE, PLATFORM_COOKIE };

export interface Auth {
  readonly module: ApiModule;
  /** Given to the kernel, which calls it for every request. */
  readonly sessions: SessionReader;
  /** For super-admin, after `db.setTenant`. The password is returned once and stored nowhere. */
  provisionTenant(
    tx: PlatformTx,
    input: { readonly tenantId: string; readonly now: Date; readonly owner: NewTenantOwner },
  ): Promise<{ userId: string; temporaryPassword: string }>;
  /** Throws `auth.invalid_credentials` when the code is wrong or was already used. */
  verifyFreshTotp(tx: PlatformTx, platformUserId: string, code: string, now: Date): Promise<void>;
  /** Command line only: creates the first owner, or lets a locked-out one back in. */
  restorePlatformOwner(
    input: { readonly email: string; readonly fullName: string },
    now: Date,
  ): Promise<{ email: string; temporaryPassword: string }>;
}

export interface AuthOptions extends Pick<
  AuthDeps,
  'db' | 'cache' | 'snapshots' | 'quota' | 'impersonation'
> {
  readonly config: Pick<Config, 'role' | 'key'>;
  /** Shared with the order portal: the limit on its memory holds for one instance. */
  readonly hasher?: AuthDeps['hasher'];
  /** Replaced in tests only. */
  readonly permissions?: AuthDeps['permissions'];
}

export function createAuth(options: AuthOptions): Auth {
  const { config, hasher = new Argon2Hasher(), permissions = PERMISSIONS, ...ports } = options;
  const keys = { pin: config.key('pin'), totp: config.key('totp') };
  const deps: AuthDeps = { ...ports, hasher, permissions, keys };
  return {
    module: {
      name: 'auth-rbac',
      routes: [...tenantRoutes(deps), ...(config.role === 'cloud' ? platformRoutes(deps) : [])],
    },
    sessions: {
      readTenant: (cookies, meta) => readTenantSession(deps, cookies[TENANT_COOKIE], meta),
      readPlatform: (cookies, meta) => readPlatformSession(deps, cookies[PLATFORM_COOKIE], meta),
    },
    provisionTenant: (tx, input) => provisionTenant(deps, tx, input),
    verifyFreshTotp: (tx, id, code, now) => verifyFreshTotp(deps, tx, id, code, now),
    restorePlatformOwner: (input, now) => restorePlatformOwner(deps, input, now),
  };
}
