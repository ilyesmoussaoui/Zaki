import {
  createAuditIsca,
  type AuditIsca,
  type AuditIscaModule,
  type OwnNode,
} from './modules/audit-isca/index.js';
import {
  Argon2Hasher,
  createAuth,
  type Auth,
  type UserQuotaPort,
} from './modules/auth-rbac/index.js';
import {
  consumeQuota,
  createEntitlements,
  createLicenseSigner,
  releaseQuota,
  trustKeys,
  TRUSTED_LICENSE_KEYS,
  type Entitlements,
  type QuotaRequest,
} from './modules/entitlements/index.js';
import { fiscalDz, rulesetDefects } from './modules/fiscal-dz/index.js';
import {
  createBundleSigner,
  createCloudNodes,
  createServerNode,
  createSetup,
  nodeFolder,
  type LocalDeps,
  type ServerIdentity,
} from './modules/node-sync/index.js';
import { createSuperAdmin, impersonationPort } from './modules/super-admin/index.js';
import {
  AppError,
  type ApiModule,
  type SessionReader,
  type SnapshotProvider,
  type TenantContext,
} from './platform/kernel/index.js';
import type { Log } from './platform/outbox/index.js';
import { createFiles, diskStore, type Files } from './platform/storage/index.js';
import { CHAIN_SERIALIZERS, createErp, PREFLIGHT_CHECKS, provisionCompany } from './erp.js';
import type { Runtime } from './runtime.js';

/** What the web server needs. */
export interface Site {
  readonly modules: readonly ApiModule[];
  readonly sessions: SessionReader;
  readonly snapshots: SnapshotProvider;
}
export interface App extends Site {
  readonly auth: Auth;
  readonly files: Files;
  readonly auditIsca: AuditIsca;
}

export type AppParts = Omit<Runtime, 'log'> & {
  /** On a customer's server: who it is, from `openInstallation`. */
  readonly server?: ServerIdentity;
  /** Replaced in tests only. Defaults to the keys shipped with this release. */
  readonly trustedKeys?: readonly string[];
  readonly fetch?: typeof fetch;
  /** What a job could not do. Left out in tests that run none. */
  readonly log?: Log;
};
const silent: Log = { info: () => undefined, error: () => undefined };

const auditOf = (
  { config, db }: Pick<AppParts, 'config' | 'db'>,
  own: OwnNode,
  sealKey: ServerIdentity['privateKey'],
  tenants: () => Promise<readonly string[]>,
): AuditIscaModule =>
  createAuditIsca({
    db,
    store: diskStore(config.storagePath),
    own,
    sealKey,
    serializers: CHAIN_SERIALIZERS,
    rulesetDefects,
    tenants,
    clock: () => new Date(),
  });

const localParts = ({
  config,
  db,
  fetch: send,
  trustedKeys = TRUSTED_LICENSE_KEYS,
}: AppParts): LocalDeps => ({
  db,
  store: diskStore(config.storagePath),
  storagePath: config.storagePath,
  folder: nodeFolder(config.nodeStatePath),
  cloudUrl: config.cloudUrl,
  version: config.version,
  keys: trustKeys(trustedKeys),
  ...(send ? { fetch: send } : {}),
});

/** A customer's server: rights come from its licence, records are signed with its own key. */
function onServer(parts: AppParts, server: ServerIdentity) {
  const { config, db, cache, trustedKeys } = parts;
  const { tenantId, nodeId, publicKey, privateKey } = server;
  const tenants = async () => [tenantId];
  const audit = auditOf(parts, { kind: 'LOCAL_SERVER', nodeId }, privateKey, tenants);
  const entitlements = createEntitlements({
    config,
    db,
    cache,
    local: {
      node: { tenantId, publicKey },
      trustedClock: audit,
      ...(trustedKeys ? { trustedKeys } : {}),
    },
  });
  if (!entitlements.local) throw new Error('A server reads its rights from a licence');
  return { audit, tenants, entitlements, local: entitlements.local };
}

/** The one place where modules meet. Nothing connects before `start`. */
export function createApp(parts: AppParts): App {
  const { config, db, cache } = parts;
  const store = diskStore(config.storagePath);

  const common = (
    entitlements: Entitlements,
    audit: AuditIscaModule,
    tenants: () => Promise<readonly string[]>,
  ) => {
    const seat = (ctx: TenantContext): QuotaRequest => ({
      snapshot: ctx.entitlements,
      key: 'max_users',
      fiscalDate: ctx.fiscalDate,
    });
    const quota: UserQuotaPort = {
      take: async (tx, ctx) => void (await consumeQuota(tx, seat(ctx))),
      release: async (tx, ctx) => void (await releaseQuota(tx, seat(ctx))),
    };
    const hasher = new Argon2Hasher();
    const auth = createAuth({
      hasher,
      config,
      db,
      cache,
      snapshots: entitlements.snapshots,
      quota,
      impersonation: config.role === 'cloud' ? impersonationPort({ db }) : null,
    });
    const storage = createFiles({
      db,
      store,
      takeSpace: async (tx, ctx, amount) =>
        void (await consumeQuota(tx, {
          snapshot: ctx.entitlements,
          key: 'storage_mb',
          fiscalDate: ctx.fiscalDate,
          amount,
        })),
    });
    const { files } = storage;
    return {
      modules: [
        entitlements.module,
        auth.module,
        storage.module,
        ...createErp({
          db,
          cache,
          files,
          snapshots: entitlements.snapshots,
          tenants,
          auditIsca: audit,
          rendererUrl: config.rendererUrl,
          owner: {
            messaging: {
              telegram: config.telegram,
              whatsapp: config.whatsapp,
              privateAddresses: config.role === 'local',
            },
            signingKey: config.key('alerts'),
            log: parts.log ?? silent,
            clock: () => new Date(),
          },
          version: config.version,
          hasher,
          publicUrl: config.publicUrl,
        }),
      ],
      sessions: auth.sessions,
      snapshots: entitlements.snapshots,
      auth,
      files,
      auditIsca: audit.calls,
    };
  };

  if (config.role === 'local') {
    if (!parts.server) throw new Error('A customer’s server must be activated first');
    const { audit, tenants, entitlements, local } = onServer(parts, parts.server);
    const app = common(entitlements, audit, tenants);
    const node = createServerNode({
      ...localParts(parts),
      identity: parts.server,
      entitlements: local,
      provisionCompany: async (tx, company) =>
        provisionCompany(tx, {
          ...company,
          snapshot: await entitlements.snapshots.current(company.tenantId, company.now),
        }),
    });
    return { ...app, modules: [...app.modules, node] };
  }

  const { cloudNode, licenseSigning } = config;
  if (!cloudNode || !licenseSigning) throw new Error('The cloud needs its signing keys');
  const entitlements = createEntitlements({
    config,
    db,
    cache,
    preflightChecks: PREFLIGHT_CHECKS,
  });
  if (!entitlements.cloud) throw new Error('The cloud resolves rights itself');
  const tenants = () =>
    db.withPlatform(async (tx) => {
      // Customers with their own server are sealed and verified there. Here is only a copy.
      const copies = await tx.replicationTenant.findMany({ select: { tenantId: true } });
      const rows = await tx.tenant.findMany({
        where: { id: { notIn: copies.map((copy) => copy.tenantId) } },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      return rows.map((row) => row.id);
    });
  const audit = auditOf(parts, { kind: 'CLOUD' }, cloudNode.privateKey, tenants);
  const app = common(entitlements, audit, tenants);
  const superAdmin = createSuperAdmin({
    config,
    db,
    cache,
    store,
    entitlements: entitlements.cloud,
    auth: app.auth,
    provisionCompany,
  });
  const nodes = createCloudNodes({
    db,
    cache,
    store,
    signer: createBundleSigner(
      licenseSigning.privateKey,
      createLicenseSigner(licenseSigning).keyId,
    ),
    entitlements: entitlements.cloud,
    version: config.version,
  });
  return { ...app, modules: [...app.modules, superAdmin, nodes] };
}

/** A customer's server before its activation: one screen, no session, nothing else. */
export function createSetupSite(
  parts: AppParts,
  options: {
    readonly state: 'NEW' | 'RESTORED';
    readonly onActivated: () => void;
    readonly onError: (error: unknown) => void;
  },
): Site {
  const local = localParts(parts);
  if (local.keys.size === 0) {
    throw new Error('This release trusts no vendor key: see apps/api/vendor-keys/README.md');
  }
  const module = createSetup({
    ...local,
    ...options,
    cache: parts.cache,
    forServer(server) {
      const { audit, entitlements, local: licences } = onServer(parts, server);
      return {
        entitlements: licences,
        async takeOver(tx, ctx, from) {
          const snapshot = await entitlements.snapshots.current(ctx.tenantId, ctx.now);
          const inCompany = { ...ctx, entitlements: snapshot };
          await fiscalDz.closeSeries(tx, inCompany, from.nodeId, from.reason);
          await audit.calls.takeOver(tx, inCompany, from);
        },
      };
    },
  });
  return {
    modules: [module],
    sessions: { readTenant: async () => null, readPlatform: async () => null },
    snapshots: {
      current: async () => {
        throw new AppError('auth.unauthenticated');
      },
    },
  };
}
