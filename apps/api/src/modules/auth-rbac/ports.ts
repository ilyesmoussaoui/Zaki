import type { Hasher } from './crypto/hasher.js';
import type { PermissionDefinition } from '@zaki/contracts';
import type { Cache } from '../../platform/cache/index.js';
import type { Database, TenantTx } from '../../platform/database/index.js';
import type { SnapshotProvider, TenantContext } from '../../platform/kernel/index.js';

/** Implemented by entitlements. Counts users against `max_users`. */
export interface UserQuotaPort {
  /** Takes a place, or throws `quota.exceeded`. Runs in the transaction that adds the user. */
  take(tx: TenantTx, ctx: TenantContext): Promise<void>;
  release(tx: TenantTx, ctx: TenantContext): Promise<void>;
}

/** Implemented by super-admin: a support agent looking at a customer's account. */
export interface ImpersonationPort {
  /** `tokenHash` is the SHA-256 of the whole token, in hex. Null when unknown, ended or expired. */
  resolve(
    tokenHash: string,
    now: Date,
  ): Promise<{
    readonly sessionId: string;
    readonly tenantId: string;
    readonly platformUserId: string;
    readonly agent: string;
    readonly reason: string;
    readonly expiresAt: Date;
  } | null>;
  end(sessionId: string, now: Date): Promise<void>;
}

export interface AuthDeps {
  readonly db: Database;
  readonly cache: Cache;
  /** Changing one makes every PIN, or every TOTP enrolment, unusable. */
  readonly keys: { readonly pin: Buffer; readonly totp: Buffer };
  readonly snapshots: SnapshotProvider;
  readonly quota: UserQuotaPort;
  /** Null on a local server, where support sessions do not exist. */
  readonly impersonation: ImpersonationPort | null;
  readonly hasher: Hasher;
  readonly permissions: Readonly<Record<string, PermissionDefinition>>;
}
