import {
  FLAG_KEYS,
  HEADERS,
  MODULE_KEYS,
  PERMISSIONS,
  QUOTA_KEYS,
  type Endpoint,
  type EntitlementSnapshot,
  type ErrorCode,
  type FlagKey,
  type ModuleKey,
  type PermissionKey,
  type QuotaKey,
} from '@zaki/contracts';
import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import { createMemoryCache } from '../../../platform/cache/index.js';
import type { TenantTx } from '../../../platform/database/index.js';
import { buildServer } from '../../../platform/http/index.js';
import {
  fiscalDateOf,
  type ApiModule,
  type DossierContext,
  type TenantIdentity,
  type ValidationScope,
} from '../../../platform/kernel/index.js';
import { createTenant, createTestDatabase } from '../../../testing/index.js';
import { createCatalog, provisionCatalog, tvaRatesFrom } from '../../catalog-colisage/index.js';
import { createInventory, provisionInventory, type InventoryDeps } from '../index.js';
import { createHomeNode, testAudit, testFiscal } from './legal-records.js';

export interface Answer<T> {
  readonly status: number;
  readonly code: ErrorCode | undefined;
  readonly problem: {
    params?: Record<string, unknown>;
    fields?: { path: string; code: string }[];
  };
  readonly body: T;
}
export interface Rights {
  readonly modules?: Partial<Record<ModuleKey, boolean>>;
  readonly flags?: Partial<Record<FlagKey, boolean>>;
  readonly quotas?: Partial<Record<QuotaKey, number | null>>;
}
export type World = Awaited<ReturnType<typeof createWorld>>;
export type Customer = Awaited<ReturnType<World['customer']>>;

const NO_OPTIONS: Record<FlagKey, boolean> = Object.fromEntries(
  FLAG_KEYS.map((key) => [key, false]),
) as Record<FlagKey, boolean>;

/**
 * HTTP, kernel, modules and PostgreSQL as in production. Only login, entitlements and the two
 * legal modules are stand-ins. `more` adds the modules of a higher layer.
 */
export async function createWorld(
  more: (parts: {
    readonly deps: InventoryDeps;
    readonly fiscal: ReturnType<typeof testFiscal>['fiscal'];
    readonly inventory: ReturnType<typeof createInventory>['inventory'];
    readonly catalog: ReturnType<typeof createCatalog>['catalog'];
  }) => readonly ApiModule[] = () => [],
) {
  const t = await createTestDatabase();
  const { db } = t;
  const clock = { now: new Date('2026-06-15T09:00:00.000Z') };
  const cache = createMemoryCache(() => clock.now.getTime());
  const rate = (code: string, value: string) => ({
    code,
    rate: value,
    isExempt: value === '0',
    legalMentionFr: null,
    legalMentionAr: null,
  });
  const ruleset = {
    tvaRates: [rate('TVA19', '19'), rate('TVA9', '9'), rate('EXO', '0')],
    stampBrackets: [],
    irgBrackets: [],
    contributionRates: [],
    paymentModes: [],
    parameters: [],
    g50Lines: [],
    id: randomUUID(),
    code: 'DZ-TEST',
    version: 1,
    legalReference: 'test',
    effectiveFrom: '2026-01-01',
    effectiveTo: null,
    contentSha256: '0'.repeat(64),
  };
  const legal = testFiscal(ruleset);
  const tiers = new Map<string, string | null>();

  const deps: InventoryDeps = { db, audit: testAudit, fiscal: legal.fiscal };
  const stock = createInventory(deps);
  const products = createCatalog({
    db,
    stock: stock.stock,
    tva: tvaRatesFrom(legal.fiscal),
    clients: {
      async read(tx, _ctx, clientId) {
        const found = await tx.partner.findFirst({ where: { id: clientId, isCustomer: true } });
        return found && { priceTierId: tiers.get(clientId) ?? null };
      },
    },
  });

  const people = new Map<string, TenantIdentity>();
  const rights = new Map<string, Rights>();
  const snapshotOf = (tenantId: string): EntitlementSnapshot => {
    const own = rights.get(tenantId);
    const every = <K extends string, V>(keys: readonly K[], value: V) =>
      Object.fromEntries(keys.map((key) => [key, value])) as Record<K, V>;
    return {
      tenantId,
      version: 1,
      revision: '1',
      lifecycle: 'ACTIVE',
      preset: null,
      modules: { ...every(MODULE_KEYS, true), ...own?.modules },
      flags: { ...NO_OPTIONS, enable_promo_free_units: true, ...own?.flags },
      quotas: { ...every(QUOTA_KEYS, null), ...own?.quotas },
      resolvedAt: '2026-01-01T00:00:00Z',
    };
  };
  const server = await buildServer({
    config: {
      publicUrl: 'https://zaki.test',
      trustedProxies: [],
      // No test expects a 500, so its cause is printed.
      logLevel: 'error',
      key: () => Buffer.alloc(32, 1),
    },
    db,
    cache,
    sessions: {
      readTenant: async (cookies) => people.get(cookies.as ?? '') ?? null,
      readPlatform: async () => null,
    },
    snapshots: { current: async (tenantId) => snapshotOf(tenantId) },
    modules: [
      products.module,
      stock.module,
      ...more({
        deps,
        fiscal: legal.fiscal,
        inventory: stock.inventory,
        catalog: products.catalog,
      }),
    ],
    clock: () => clock.now,
  });

  /** A customer with one company, as it is right after its account was opened. */
  async function customer(own: Rights = {}) {
    const tenant = await createTenant(t);
    const { tenantId, dossierId } = tenant;
    rights.set(tenantId, own);
    await createHomeNode(t, tenantId, dossierId);
    await db.withTenant({ tenantId }, async (tx) => {
      await provisionCatalog(tx, { tenantId, now: clock.now });
      await provisionInventory(tx, {
        tenantId,
        dossierId,
        snapshot: snapshotOf(tenantId),
        now: clock.now,
      });
    });
    const person = async (
      permissions: readonly PermissionKey[] | 'OWNER',
      existing?: string,
    ): Promise<{ userId: string; call: Call }> => {
      const isTenantOwner = permissions === 'OWNER';
      const username = `u${people.size}`;
      const userId =
        existing ??
        String(
          (
            await t.insert('users', {
              id: randomUUID(),
              tenant_id: tenantId,
              username,
              full_name: username,
              password_hash: '!',
              status: 'ACTIVE',
              is_tenant_owner: false,
              must_change_password: false,
            })
          ).id,
        );
      const held = isTenantOwner ? (Object.keys(PERMISSIONS) as PermissionKey[]) : permissions;
      people.set(userId, {
        tenantId,
        userId,
        username,
        sessionId: userId,
        locale: 'fr',
        isTenantOwner,
        mustChangePassword: false,
        dossiers: new Map([[dossierId, new Set(held)]]),
        defaultDossierId: dossierId,
        impersonation: null,
      });
      return { userId, call: (endpoint, input) => send(userId, endpoint, input) };
    };
    const owner = await person('OWNER', tenant.userId);
    const context = (): DossierContext => ({
      tenantId,
      dossierId,
      userId: tenant.userId,
      requestId: randomUUID(),
      now: clock.now,
      fiscalDate: fiscalDateOf(clock.now),
      entitlements: snapshotOf(tenantId),
    });
    return {
      ...tenant,
      person,
      call: owner.call,
      context,
      /** Runs a call of another module, in a validating transaction. */
      validate: <T>(
        work: (tx: TenantTx, v: ValidationScope) => Promise<T>,
        as: Partial<DossierContext> = {},
      ) =>
        db.withTenant({ tenantId }, async (tx) =>
          work(tx, await testAudit.begin(tx, { ...context(), ...as })),
        ),
      read: <T>(work: (tx: TenantTx) => Promise<T>) => db.withTenant({ tenantId }, work),
    };
  }

  async function send<E extends Endpoint>(
    userId: string,
    e: E,
    input: CallInput = {},
  ): Promise<Answer<z.output<E['response']>>> {
    const response = await server.inject({
      method: e.method,
      url: e.path.replace(/:(\w+)/g, (_, name: string) => input.params?.[name] ?? ''),
      cookies: { as: userId },
      ...(input.query ? { query: input.query } : {}),
      ...(input.body === undefined ? {} : { payload: input.body as object }),
      headers: e.idempotent ? { [HEADERS.idempotencyKey]: input.key ?? randomUUID() } : {},
    });
    const body = response.body === '' ? null : response.json();
    const failed = response.statusCode >= 400;
    return {
      status: response.statusCode,
      code: failed ? body.code : undefined,
      problem: failed ? body : {},
      body,
    };
  }

  return {
    t,
    db,
    clock,
    rights,
    tiers,
    legal,
    ruleset,
    customer,
    inventory: stock.inventory,
    catalog: products.catalog,
    async close() {
      await server.close();
      await t.close();
    },
  };
}

export interface CallInput {
  readonly params?: Record<string, string>;
  readonly query?: Record<string, string>;
  readonly body?: unknown;
  /** Idempotency key. A new one by default. */
  readonly key?: string;
}
export type Call = <E extends Endpoint>(
  endpoint: E,
  input?: CallInput,
) => Promise<Answer<z.output<E['response']>>>;

/** The body, or a failure that shows the problem instead of a missing property later on. */
export function ok<T>(answer: Answer<T>): T {
  if (answer.status >= 400) throw new Error(`${answer.status} ${JSON.stringify(answer.problem)}`);
  return answer.body;
}
