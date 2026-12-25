import {
  consumeQuota,
  createEntitlements,
  releaseQuota,
  type QuotaRequest,
} from './modules/entitlements/index.js';
import { createAuth, type Auth, type UserQuotaPort } from './modules/auth-rbac/index.js';
import { createSuperAdmin, impersonationPort } from './modules/super-admin/index.js';
import type {
  ApiModule,
  SessionReader,
  SnapshotProvider,
  TenantContext,
} from './platform/kernel/index.js';
import type { Runtime } from './runtime.js';

export interface App {
  readonly modules: readonly ApiModule[];
  readonly sessions: SessionReader;
  readonly snapshots: SnapshotProvider;
  readonly auth: Auth;
}

/** The one place where modules meet. Nothing connects before `start`. */
export function createApp({ config, db, cache }: Omit<Runtime, 'log'>): App {
  if (config.role === 'local') {
    // Rights come from a licence bound to the server's own key, which registration creates.
    throw new Error('ZAKI_ROLE=local is not available yet: see SPEC.md, section 19, Phase 5');
  }
  const entitlements = createEntitlements({ config, db, cache });
  if (!entitlements.cloud) throw new Error('The cloud resolves rights itself');
  const seat = (ctx: TenantContext): QuotaRequest => ({
    snapshot: ctx.entitlements,
    key: 'max_users',
    fiscalDate: ctx.fiscalDate,
  });
  const quota: UserQuotaPort = {
    take: async (tx, ctx) => void (await consumeQuota(tx, seat(ctx))),
    release: async (tx, ctx) => void (await releaseQuota(tx, seat(ctx))),
  };
  const auth = createAuth({
    config,
    db,
    cache,
    snapshots: entitlements.snapshots,
    quota,
    impersonation: impersonationPort({ db }),
  });
  const superAdmin = createSuperAdmin({
    config,
    db,
    cache,
    entitlements: entitlements.cloud,
    auth,
  });
  return {
    modules: [entitlements.module, auth.module, superAdmin],
    sessions: auth.sessions,
    snapshots: entitlements.snapshots,
    auth,
  };
}
