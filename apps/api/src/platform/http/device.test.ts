import { endpoint, type EntitlementSnapshot } from '@zaki/contracts';
import { createDeviceKeys, signRequest, webCryptoSigner, type Signer } from '@zaki/sync-protocol';
import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  createTenant,
  createTestDatabase,
  newId,
  type TestDatabase,
  type TestTenant,
} from '../../testing/index.js';
import { createMemoryCache } from '../cache/index.js';
import { route, type DeviceContext } from '../kernel/index.js';
import { buildServer, UNGATED } from './index.js';

const answer = z.object({ node: z.string(), kind: z.string(), size: z.number() });
const body = z.object({ text: z.string() });
const send = endpoint({
  id: 's.send',
  method: 'POST',
  path: '/sync/v1/send',
  access: {
    audience: 'device',
    kinds: ['VAN_DEVICE', 'LOCAL_SERVER'],
    allowedUntil: 'READ_ONLY',
    allowQuarantined: true,
    maxBodyBytes: 8 * 1024 * 1024,
  },
  query: z.object({ part: z.string().optional() }),
  body,
  response: answer,
});
const vanOnly = endpoint({
  id: 's.van',
  method: 'GET',
  path: '/sync/v1/van',
  access: { audience: 'device', kinds: ['VAN_DEVICE'], gate: { module: 'cash_van_dsd' } },
  response: answer,
});
const small = endpoint({
  id: 's.small',
  method: 'POST',
  path: '/sync/v1/small',
  access: { audience: 'device', kinds: ['VAN_DEVICE'] },
  body,
  response: answer,
});

const NOW = new Date('2027-01-04T10:00:00.000Z');
let t: TestDatabase;
let app: FastifyInstance;
let snapshot: EntitlementSnapshot;
let tenant: TestTenant;
let other: TestTenant;
let van: Device;

interface Device {
  readonly tenantId: string;
  readonly nodeId: string;
  readonly signer: Signer;
}

async function device(of: TestTenant, status = 'ACTIVE', kind = 'VAN_DEVICE'): Promise<Device> {
  const signer = await webCryptoSigner(await createDeviceKeys());
  const nodeId = await newId(t);
  await t.insert('sync_nodes', {
    tenant_id: of.tenantId,
    id: nodeId,
    code: nodeId.slice(-8),
    name: 'Camion',
    kind,
    status,
    public_key: signer.publicKey,
  });
  return { tenantId: of.tenantId, nodeId, signer };
}

beforeAll(async () => {
  t = await createTestDatabase();
  tenant = await createTenant(t);
  other = await createTenant(t);
  van = await device(tenant);
  const handler = async (input: { body?: { text: string } | undefined }, ctx: DeviceContext) => ({
    node: ctx.device.nodeId,
    kind: ctx.device.kind,
    size: input.body?.text.length ?? 0,
  });
  app = await buildServer({
    config: {
      publicUrl: 'https://zaki.test',
      trustedProxies: ['loopback'],
      logLevel: 'silent',
      key: () => Buffer.alloc(32, 1),
    },
    db: t.db,
    cache: createMemoryCache(() => NOW.getTime()),
    clock: () => NOW,
    sessions: { readTenant: async () => null, readPlatform: async () => null },
    snapshots: { current: async () => snapshot },
    drainMs: 200,
    modules: [
      {
        name: 'test',
        routes: [route(send, handler), route(vanOnly, handler), route(small, handler)],
      },
    ],
  });
});
afterAll(async () => {
  await app?.close();
  await t?.close();
});
beforeEach(() => {
  snapshot = { ...UNGATED, tenantId: tenant.tenantId, revision: 'r1' };
});

interface Overrides {
  url?: string;
  payload?: unknown;
  time?: Date;
  headers?: Record<string, string>;
}
async function sign(from: Device, method: 'GET' | 'POST', path: string, over: Overrides = {}) {
  const text = over.payload === undefined ? '' : JSON.stringify(over.payload);
  const headers = await signRequest(
    {
      tenantId: from.tenantId,
      nodeId: from.nodeId,
      method,
      path,
      body: text,
      time: (over.time ?? NOW).toISOString(),
      nonce: randomUUID(),
    },
    from.signer,
  );
  return {
    method,
    url: over.url ?? path,
    ...(text ? { payload: text } : {}),
    headers: {
      ...(text ? { 'content-type': 'application/json' } : {}),
      ...headers,
      ...over.headers,
    },
  };
}
type Request = Awaited<ReturnType<typeof sign>>;
const inject = async (request: Request) => {
  const res = await app.inject(request);
  return {
    status: res.statusCode,
    body: res.json(),
    revision: res.headers['x-entitlements-version'],
  };
};
const payload = { text: 'bon de livraison' };
const post = async (from: Device, over: Overrides = {}) =>
  inject(await sign(from, 'POST', '/sync/v1/send?part=1', { payload, ...over }));
const refused = { status: 401, body: { code: 'device.unauthenticated' } };

describe('a request signed by a device', () => {
  it('reaches the handler with the tenant, the device and its kind', async () => {
    expect(await post(van)).toMatchObject({
      status: 200,
      body: { node: van.nodeId, kind: 'VAN_DEVICE', size: 16 },
      revision: 'r1',
    });
    const server = await device(tenant, 'ACTIVE', 'LOCAL_SERVER');
    expect((await post(server)).body.kind).toBe('LOCAL_SERVER');
  });

  it('is refused with the key of another device', async () => {
    const stranger = await device(tenant);
    expect(await post({ ...van, signer: stranger.signer })).toMatchObject(refused);
  });

  it('is refused when it arrives a second time', async () => {
    const request = await sign(van, 'POST', '/sync/v1/send?part=1', { payload });
    expect((await inject(request)).status).toBe(200);
    expect(await inject(request)).toMatchObject(refused);
  });

  it('is refused when the address or the body changed on the way', async () => {
    expect(await post(van, { url: '/sync/v1/send?part=2' })).toMatchObject(refused);
    const request = await sign(van, 'POST', '/sync/v1/send?part=1', { payload });
    expect(await inject({ ...request, payload: '{"text":"autre"}' })).toMatchObject(refused);
  });

  it('tells a device whose clock is wrong what time it is, and nobody else', async () => {
    const late = new Date(NOW.getTime() - 5 * 60_000 - 1);
    expect(await post(van, { time: late })).toMatchObject({
      status: 401,
      body: { code: 'device.clock_skew', params: { serverTime: NOW.toISOString() } },
    });
    expect((await post(van, { time: new Date(NOW.getTime() + 5 * 60_000) })).status).toBe(200);
    const stranger = await device(tenant);
    expect(await post({ ...van, signer: stranger.signer }, { time: late })).toMatchObject(refused);
  });

  it('is refused for a device of another tenant, whichever tenant it names', async () => {
    const foreign = await device(other);
    expect((await post(foreign)).status).toBe(200);
    expect(await post({ ...foreign, tenantId: tenant.tenantId })).toMatchObject(refused);
    expect(await post({ ...van, tenantId: other.tenantId })).toMatchObject(refused);
  });

  it('stops working the moment the device is withdrawn', async () => {
    const lost = await device(tenant);
    expect((await post(lost)).status).toBe(200);
    await t.sql(`UPDATE sync_nodes SET status = 'RETIRED' WHERE id = $1`, [lost.nodeId]);
    expect(await post(lost)).toMatchObject({ status: 401, body: { code: 'device.revoked' } });
  });

  it('is refused before enrolment ends, and from the cloud node itself', async () => {
    expect(await post(await device(tenant, 'PENDING'))).toMatchObject(refused);
    expect(await post(await device(tenant, 'ACTIVE', 'CLOUD'))).toMatchObject(refused);
  });

  it('gets through from a quarantined device only where the route allows it', async () => {
    const broken = await device(tenant, 'QUARANTINED');
    expect((await post(broken)).status).toBe(200);
    expect(await inject(await sign(broken, 'GET', '/sync/v1/van'))).toMatchObject({
      status: 409,
      body: { code: 'device.quarantined' },
    });
  });

  it('is refused without headers, with one missing, and with garbage', async () => {
    expect(
      await inject({ method: 'GET', url: '/sync/v1/van', headers: {} } as never),
    ).toMatchObject(refused);
    const request = await sign(van, 'GET', '/sync/v1/van');
    for (const name of Object.keys(request.headers)) {
      const rest = Object.fromEntries(
        Object.entries(request.headers).filter(([other]) => other !== name),
      );
      expect(await inject({ ...request, headers: rest } as never), name).toMatchObject(refused);
      expect(
        await inject({ ...request, headers: { ...request.headers, [name]: 'x' } } as never),
        name,
      ).toMatchObject(refused);
    }
  });
});

describe('a device route', () => {
  it('names the kinds of machine it answers', async () => {
    const server = await device(tenant, 'ACTIVE', 'LOCAL_SERVER');
    expect((await inject(await sign(van, 'GET', '/sync/v1/van'))).status).toBe(200);
    expect((await inject(await sign(server, 'GET', '/sync/v1/van'))).status).toBe(404);
  });

  it('closes with its module, while legal records are still accepted', async () => {
    snapshot = { ...snapshot, modules: { ...snapshot.modules, cash_van_dsd: false } };
    expect((await inject(await sign(van, 'GET', '/sync/v1/van'))).status).toBe(404);
    expect((await post(van)).status).toBe(200);
  });

  it('follows the state of the subscription', async () => {
    snapshot = { ...snapshot, lifecycle: 'READ_ONLY' };
    expect((await post(van)).status).toBe(200);
    expect((await inject(await sign(van, 'GET', '/sync/v1/van'))).status).toBe(200);
    expect(await inject(await sign(van, 'POST', '/sync/v1/small', { payload }))).toMatchObject({
      status: 403,
      body: { code: 'tenant.read_only' },
    });
  });

  it('takes a large batch where the route allows it, and 2 MB elsewhere', async () => {
    const large = { text: 'é'.repeat(3_000_000) };
    expect((await post(van, { payload: large })).body.size).toBe(3_000_000);
    expect(
      await inject(await sign(van, 'POST', '/sync/v1/small', { payload: large })),
    ).toMatchObject({ status: 400, body: { fields: [{ code: 'too_large' }] } });
    expect(await post(van, { payload: { text: 'x'.repeat(9_000_000) } })).toMatchObject({
      status: 400,
    });
  });

  it('checks its input like any other', async () => {
    expect(await post(van, { payload: { text: 5 } })).toMatchObject({
      status: 400,
      body: { code: 'request.invalid' },
    });
  });
});
