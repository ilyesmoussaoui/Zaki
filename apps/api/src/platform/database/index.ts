import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from './generated/client.js';
import { tenantExtension } from './tenant-extension.js';
import type { PlatformTx, TenantTx } from './transactions.js';

export { Prisma };
export type { $Enums } from './generated/client.js';
export * from './audit.js';
export { sqlErrorOf } from './sql-error.js';
export type { PlatformTx, TenantTx } from './transactions.js';
export { TenantMismatchError } from './tenant-extension.js';

export interface TenantScope {
  readonly tenantId: string;
  /** Present on a TenantContext. A support session is forced onto the read-only role. */
  readonly identity?: { readonly impersonation?: unknown };
  readonly readOnly?: boolean;
}

/** For the few jobs that move a customer's whole history. A request keeps the default. */
export interface TxOptions {
  readonly timeoutMs?: number;
}

export interface Database {
  /** The only way to reach tenant data. Rolls back when `work` throws. */
  withTenant<T>(
    scope: TenantScope,
    work: (tx: TenantTx) => Promise<T>,
    options?: TxOptions,
  ): Promise<T>;
  /** Control plane and local licence import. Throws where the role is not configured. */
  withPlatform<T>(work: (tx: PlatformTx) => Promise<T>, options?: TxOptions): Promise<T>;
  /** Opens one tenant's rows inside a platform transaction. */
  setTenant(tx: PlatformTx, tenantId: string): Promise<void>;
  /** Login: finds a tenant by its slug before any row is visible. */
  resolveTenant(slug: string): Promise<{ tenantId: string; status: string } | null>;
  tenantsWithPendingEvents(limit: number): Promise<string[]>;
  /** Owner alerts that wait to be sent. Leaves out customers served by their own server. */
  tenantsWithDueAlerts(now: Date, limit: number): Promise<string[]>;
  /** Every company at work here, for the jobs that go round them. */
  companiesToWatch(): Promise<{ tenantId: string; dossierId: string }[]>;
  /** Customers who wait for a DGI export pack. */
  tenantsWithQueuedPacks(): Promise<string[]>;
  /** Throws when the database does not answer. */
  ping(): Promise<void>;
  close(): Promise<void>;
}

export interface DatabaseUrls {
  readonly app: string;
  readonly platform?: string | undefined;
  readonly readonly?: string | undefined;
  readonly poolSize?: number | undefined;
}

const TX = { maxWait: 5_000, timeout: 15_000 } as const;
const limits = (options: TxOptions = {}) => ({ ...TX, timeout: options.timeoutMs ?? TX.timeout });
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

function connect(url: string, max: number): PrismaClient {
  return new PrismaClient({
    adapter: new PrismaPg({ connectionString: url, max, connectionTimeoutMillis: 5_000 }),
  });
}

const setting = (tx: Prisma.TransactionClient, tenantId: string) =>
  tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true)`;

export function createDatabase(urls: DatabaseUrls): Database {
  const size = urls.poolSize ?? 10;
  const app = connect(urls.app, size);
  const platform = urls.platform ? connect(urls.platform, Math.min(size, 5)) : null;
  const readonly = urls.readonly ? connect(urls.readonly, Math.min(size, 5)) : null;

  return {
    async withTenant(s, work, options) {
      if (!UUID.test(s.tenantId)) throw new Error('withTenant needs a tenant id');
      const mustRead = s.readOnly === true || Boolean(s.identity?.impersonation);
      if (mustRead && !readonly) throw new Error('The read-only database role is not configured');
      const client = mustRead && readonly ? readonly : app;
      return client.$extends(tenantExtension(s.tenantId)).$transaction(async (tx) => {
        const bound = tx as unknown as TenantTx;
        await setting(bound, s.tenantId);
        return work(bound);
      }, limits(options));
    },
    async withPlatform(work, options) {
      if (!platform) throw new Error('The platform database role is not configured');
      return platform.$transaction((tx) => work(tx as PlatformTx), limits(options));
    },
    async setTenant(tx, tenantId) {
      await setting(tx, tenantId);
    },
    async resolveTenant(slug) {
      const rows = await app.$queryRaw<{ tenant_id: string; status: string }[]>`
        SELECT tenant_id, status FROM zaki_resolve_tenant(${slug})`;
      const row = rows[0];
      return row ? { tenantId: row.tenant_id, status: row.status } : null;
    },
    async tenantsWithPendingEvents(limit) {
      const rows = await app.$queryRaw<{ tenant_id: string }[]>`
        SELECT tenant_id FROM zaki_tenants_with_pending_events(${limit}::int)`;
      return rows.map((r) => r.tenant_id);
    },
    async tenantsWithDueAlerts(now, limit) {
      const rows = await app.$queryRaw<{ tenant_id: string }[]>`
        SELECT tenant_id FROM zaki_tenants_with_due_alerts(${now}, ${limit}::int)`;
      return rows.map((r) => r.tenant_id);
    },
    async companiesToWatch() {
      const rows = await app.$queryRaw<{ tenant_id: string; dossier_id: string }[]>`
        SELECT tenant_id, dossier_id FROM zaki_companies_to_watch()`;
      return rows.map((r) => ({ tenantId: r.tenant_id, dossierId: r.dossier_id }));
    },
    async tenantsWithQueuedPacks() {
      const rows = await app.$queryRaw<{ tenant_id: string }[]>`
        SELECT tenant_id FROM zaki_tenants_with_queued_packs()`;
      return rows.map((r) => r.tenant_id);
    },
    async ping() {
      await app.$queryRaw`SELECT 1`;
    },
    async close() {
      await Promise.all([app, platform, readonly].map((c) => c?.$disconnect()));
    },
  };
}
