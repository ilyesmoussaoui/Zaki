import {
  createClient,
  FLAG_KEYS,
  MODULE_KEYS,
  PERMISSION_KEYS,
  QUOTA_KEYS,
  type ApiError,
  type EntitlementSnapshot,
  type PermissionKey,
} from '@zaki/contracts';
import { createMemoryCache } from '../../../platform/cache/index.js';
import { buildServer } from '../../../platform/http/index.js';
import type { TenantIdentity } from '../../../platform/kernel/index.js';
import { createTenant, createTestDatabase, type TestTenant } from '../../../testing/index.js';
import { createCustomFields, type CustomFieldsDeps } from '../index.js';

export const NOW = new Date('2027-02-10T09:00:00Z');

export const codeOf = (work: Promise<unknown>) =>
  work.then(
    () => 'accepted',
    (error: ApiError) => error.problem.code,
  );

/** The module behind a real server and database, called by whoever the test says. */
export async function createHarness(deps: Partial<Omit<CustomFieldsDeps, 'db'>> = {}) {
  const t = await createTestDatabase();
  const tenants: [TestTenant, TestTenant] = [await createTenant(t), await createTenant(t)];
  /** Who is calling, and what their company bought. Each test may change it. */
  const caller = {
    tenant: tenants[0],
    permissions: new Set<PermissionKey>(),
    flags: new Set<string>(),
    lifecycle: 'ACTIVE' as EntitlementSnapshot['lifecycle'],
  };
  const reset = () => {
    caller.tenant = tenants[0];
    caller.permissions = new Set(PERMISSION_KEYS);
    caller.flags = new Set(['enable_custom_print_templates', 'enable_custom_fields']);
    caller.lifecycle = 'ACTIVE';
  };
  reset();
  const identity = (): TenantIdentity => ({
    tenantId: caller.tenant.tenantId,
    userId: caller.tenant.userId,
    username: 'owner',
    sessionId: 'session',
    locale: 'fr',
    isTenantOwner: true,
    mustChangePassword: false,
    dossiers: new Map([[caller.tenant.dossierId, caller.permissions]]),
    defaultDossierId: caller.tenant.dossierId,
    impersonation: null,
  });
  const fill = <K extends string, V>(keys: readonly K[], value: (key: K) => V) =>
    Object.fromEntries(keys.map((key) => [key, value(key)])) as Record<K, V>;
  const app = await buildServer({
    config: {
      publicUrl: 'https://zaki.test',
      trustedProxies: ['loopback'],
      logLevel: 'silent',
      key: () => Buffer.alloc(32, 1),
    },
    db: t.db,
    cache: createMemoryCache(),
    clock: () => NOW,
    sessions: { readTenant: async () => identity(), readPlatform: async () => null },
    snapshots: {
      current: async () => ({
        tenantId: caller.tenant.tenantId,
        version: 1,
        revision: [...caller.flags].join(),
        lifecycle: caller.lifecycle,
        preset: null,
        modules: fill(MODULE_KEYS, () => true),
        flags: fill(FLAG_KEYS, (key) => caller.flags.has(key)),
        quotas: fill(QUOTA_KEYS, () => null),
        resolvedAt: NOW.toISOString(),
      }),
    },
    modules: [
      createCustomFields({
        db: t.db,
        company: () => Promise.reject(new Error('Not needed here')),
        renderer: null,
        sources: {},
        ...deps,
      }),
    ],
  });
  const call = createClient({
    baseUrl: 'http://zaki.test',
    fetch: async (url, init) => {
      const headers = Object.fromEntries(new Headers(init?.headers));
      const response = await app.inject({
        method: init?.method as 'GET',
        url: String(url).replace('http://zaki.test', ''),
        headers,
        ...(init?.body ? { payload: init.body as string } : {}),
      });
      const answer = new Headers();
      for (const [name, value] of Object.entries(response.headers)) answer.set(name, String(value));
      return new Response(
        response.statusCode === 204 ? null : new Uint8Array(response.rawPayload),
        {
          status: response.statusCode,
          headers: answer,
        },
      );
    },
  });
  const close = async () => {
    await app.close();
    await t.close();
  };
  return { t, tenants, caller, reset, call, close };
}
export type Harness = Awaited<ReturnType<typeof createHarness>>;
