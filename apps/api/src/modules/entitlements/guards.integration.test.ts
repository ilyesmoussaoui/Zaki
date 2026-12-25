import {
  api,
  endpoint,
  entitlementSnapshot,
  gated,
  HEADERS,
  PERMISSION_KEYS,
} from '@zaki/contracts';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createMemoryCache } from '../../platform/cache/index.js';
import type { PlatformTx } from '../../platform/database/index.js';
import { buildServer } from '../../platform/http/index.js';
import { route, type TenantIdentity } from '../../platform/kernel/index.js';
import { createTestDatabase, type TestDatabase } from '../../testing/index.js';
import { createCloudEntitlements, createLicenseSigner } from './index.js';
import { createOperator, createTenant } from './testing/database.js';
import { NOW } from './testing/fixtures.js';
import { testKey } from './testing/keys.js';

/**
 * The promise of the product, end to end: an operator turns a switch, and the feature is gone from
 * the API. Uses the shared HTTP kernel, the real database and two sample endpoints.
 */
const line = z.object({
  sku: z.string(),
  lotId: gated(z.string(), { module: 'batch_fefo' }),
});
const tenantRoute = { audience: 'tenant' } as const;
const lots = endpoint({
  id: 'test.lots',
  method: 'GET',
  path: '/api/v1/test-lots',
  access: { ...tenantRoute, gate: { module: 'batch_fefo' } },
  response: z.object({ ok: z.boolean() }),
});
const lines = endpoint({
  id: 'test.lines',
  method: 'POST',
  path: '/api/v1/test-lines',
  access: tenantRoute,
  body: line,
  response: line,
});
const avoir = endpoint({
  id: 'test.avoir',
  method: 'POST',
  path: '/api/v1/test-avoirs',
  access: { ...tenantRoute, allowedUntil: 'READ_ONLY' },
  response: z.object({ ok: z.boolean() }),
});

let test: TestDatabase;
let app: FastifyInstance;
let tenantId: string;
let change: (work: (tx: PlatformTx) => Promise<unknown>) => Promise<void>;
let setLots: (state: 'ON' | 'OFF') => Promise<void>;

beforeAll(async () => {
  test = await createTestDatabase();
  const { db } = test;
  const cache = createMemoryCache();
  const cloud = createCloudEntitlements({ db, cache, signer: createLicenseSigner(testKey()) });
  const setById = await createOperator(db);
  tenantId = await createTenant(db, 'GROSSISTE_PRO');
  change = async (work) => {
    const { announce } = await db.withPlatform(async (tx) => {
      await work(tx);
      return cloud.publishSnapshot(tx, { tenantId, reason: null, now: NOW });
    });
    await announce();
  };
  setLots = (state) =>
    change((tx) =>
      tx.tenantModuleOverride.upsert({
        where: { tenantId_moduleKey: { tenantId, moduleKey: 'batch_fefo' } },
        create: { tenantId, moduleKey: 'batch_fefo', state, setById },
        update: { state },
      }),
    );
  const dossierId = '0197a000-0000-7000-8000-00000000000d';
  const identity: TenantIdentity = {
    tenantId,
    userId: '0197a000-0000-7000-8000-00000000000e',
    username: 'owner',
    sessionId: 'session',
    locale: 'fr',
    isTenantOwner: true,
    mustChangePassword: false,
    dossiers: new Map([[dossierId, new Set(PERMISSION_KEYS)]]),
    defaultDossierId: dossierId,
    impersonation: null,
  };
  app = await buildServer({
    config: {
      publicUrl: 'https://erp.example.dz',
      trustedProxies: ['loopback'],
      logLevel: 'silent',
      key: () => Buffer.alloc(32, 1),
    },
    db,
    cache,
    clock: () => NOW,
    sessions: { readTenant: async () => identity, readPlatform: async () => null },
    snapshots: cloud.provider,
    modules: [
      cloud.module,
      {
        name: 'sample',
        routes: [
          route(lots, async () => ({ ok: true })),
          route(lines, async ({ body }) => ({ sku: body.sku, lotId: body.lotId ?? 'LOT-1' })),
          route(avoir, async () => ({ ok: true })),
        ],
      },
    ],
  });
  await cloud.module.start?.();
});
afterAll(async () => {
  await app?.close();
  await test?.close();
});

const get = (url: string) => app.inject({ method: 'GET', url });
const post = (url: string, payload?: object) =>
  app.inject({ method: 'POST', url, ...(payload ? { payload } : {}) });
/** What a caller can compare, without the values that differ on every request. */
const visible = (response: Awaited<ReturnType<typeof get>>) => {
  const body = { ...response.json<Record<string, unknown>>(), requestId: null };
  const headers = Object.keys(response.headers).filter((name) => name !== HEADERS.requestId);
  return { status: response.statusCode, body, headers: headers.sort() };
};

describe('turning a module off, then on', () => {
  it('removes its routes and fields at once, and brings them back', async () => {
    await setLots('ON');
    expect((await get(lots.path)).statusCode).toBe(200);
    expect((await post(lines.path, { sku: 'A', lotId: 'L' })).json()).toEqual({
      sku: 'A',
      lotId: 'L',
    });
    // Mandatory for those who have the module.
    expect((await post(lines.path, { sku: 'A' })).statusCode).toBe(400);
    const before = (await post(lines.path, { sku: 'A', lotId: 'L' })).headers;

    await setLots('OFF');
    expect(visible(await get(lots.path))).toEqual(visible(await get('/api/v1/never-existed')));
    const plain = await post(lines.path, { sku: 'A' });
    // The handler still returns a lot. It must not reach the client.
    expect(plain.json()).toEqual({ sku: 'A' });
    expect(plain.headers[HEADERS.entitlementsVersion]).not.toBe(
      before[HEADERS.entitlementsVersion],
    );
    expect((await post(lines.path, { sku: 'A', lotId: 'L' })).statusCode).toBe(400);

    await setLots('ON');
    expect((await get(lots.path)).statusCode).toBe(200);
  });

  it('lets a suspended customer read and correct, and nothing else', async () => {
    await setLots('ON');
    const status = (value: 'ACTIVE' | 'SUSPENDED') =>
      change((tx) => tx.tenant.update({ where: { id: tenantId }, data: { status: value } }));
    await status('SUSPENDED');
    expect((await get(lots.path)).statusCode).toBe(200);
    expect((await post(avoir.path)).statusCode).toBe(200);
    const refused = await post(lines.path, { sku: 'A', lotId: 'L' });
    expect([refused.statusCode, refused.json().code]).toEqual([403, 'tenant.read_only']);
    await status('ACTIVE');
    expect((await post(lines.path, { sku: 'A', lotId: 'L' })).statusCode).toBe(200);
  });
});

describe('GET /me/entitlements', () => {
  const load = async () => {
    const response = await get(api.session.entitlements.path);
    expect(response.statusCode).toBe(200);
    const snapshot = entitlementSnapshot.parse(response.json());
    expect(response.headers[HEADERS.entitlementsVersion]).toBe(snapshot.revision);
    return snapshot;
  };
  const setStatus = (status: 'ACTIVE' | 'ARCHIVED') =>
    change((tx) => tx.tenant.update({ where: { id: tenantId }, data: { status } }));

  it('gives screens the current rights of their own tenant', async () => {
    await setLots('ON');
    expect(await load()).toMatchObject({ tenantId, modules: { batch_fefo: true } });
    await setLots('OFF');
    expect(await load()).toMatchObject({ tenantId, modules: { batch_fefo: false } });
  });

  it('still answers an archived tenant, so the screen can say why it is closed', async () => {
    await setStatus('ARCHIVED');
    expect((await load()).lifecycle).toBe('ARCHIVED');
    await setStatus('ACTIVE');
  });
});
