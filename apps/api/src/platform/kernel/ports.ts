import type { EntitlementSnapshot } from '@zaki/contracts';
import type { PlatformIdentity, RequestMeta, TenantIdentity } from './context.js';

/** Implemented by auth-rbac. A null answer means 401. */
export interface SessionReader {
  /** Reads `__Host-zaki_session`, which starts with the tenant id. */
  readTenant(
    cookies: Readonly<Record<string, string>>,
    meta: RequestMeta,
  ): Promise<TenantIdentity | null>;
  /** Reads `__Host-zaki_platform`. */
  readPlatform(
    cookies: Readonly<Record<string, string>>,
    meta: RequestMeta,
  ): Promise<PlatformIdentity | null>;
}

/** Implemented by entitlements. Expected to answer from memory. */
export interface SnapshotProvider {
  current(tenantId: string, now: Date): Promise<EntitlementSnapshot>;
}
