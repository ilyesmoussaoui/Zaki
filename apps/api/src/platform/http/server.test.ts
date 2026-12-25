import { endpoint, gated, type EntitlementSnapshot, type PermissionKey } from '@zaki/contracts';
import type { FastifyInstance, InjectOptions } from 'fastify';
import { once } from 'node:events';
import { connect } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  createTenant,
  createTestDatabase,
  type TestDatabase,
  type TestTenant,
} from '../../testing/index.js';
import { createMemoryCache } from '../cache/index.js';
import {
  AppError,
  route,
  routeOnce,
  type ApiModule,
  type PlatformIdentity,
  type TenantIdentity,
} from '../kernel/index.js';
import { buildServer, UNGATED } from './index.js';

const permission: PermissionKey = 'auth.user.read';
const answer = z.object({ ok: z.boolean(), lot: gated(z.string(), { module: 'batch_fefo' }) });
const body = z.object({ name: z.string(), lot: gated(z.string(), { module: 'batch_fefo' }) });
const tenantRoute = { audience: 'tenant', permission } as const;

const open = endpoint({
  id: 't.open',
  method: 'POST',
  path: '/api/v1/open',
  access: tenantRoute,
  body,
  response: answer,
});
const read = endpoint({
  id: 't.read',
  method: 'GET',
  path: '/api/v1/read',
  access: tenantRoute,
  query: z.object({ limit: z.coerce.number().default(10) }),
  response: z.object({ limit: z.number(), dossierId: z.string().nullable() }),
});
const closed = endpoint({
  id: 't.closed',
  method: 'POST',
  path: '/api/v1/closed/:id',
  access: { ...tenantRoute, gate: { module: 'batch_fefo' } },
  params: z.object({ id: z.uuid() }),
  body,
  response: answer,
});
const avoir = endpoint({
  id: 't.avoir',
  method: 'POST',
  path: '/api/v1/avoir',
  access: { ...tenantRoute, allowedUntil: 'READ_ONLY' },
  response: answer,
});
const exports_ = endpoint({
  id: 't.export',
  method: 'GET',
  path: '/api/v1/export',
  access: { ...tenantRoute, allowedUntil: 'ARCHIVED', allowPasswordExpired: true },
  response: answer,
});
const broken = endpoint({
  id: 't.broken',
  method: 'GET',
  path: '/api/v1/broken',
  access: tenantRoute,
  response: answer,
});
const create = endpoint({
  id: 't.create',
  method: 'POST',
  path: '/api/v1/units',
  access: tenantRoute,
  body: z.object({ code: z.string(), fail: z.enum(['before', 'answer']).optional() }),
  response: z.object({ id: z.string() }),
  status: 201,
  idempotent: true,
});
const vendor = endpoint({
  id: 'p.owner',
  method: 'GET',
  path: '/platform/v1/owner',
  access: { audience: 'platform', roles: ['OWNER'] },
  response: z.object({ ok: z.boolean() }),
});
const hello = endpoint({
  id: 'x.hello',
  method: 'POST',
  path: '/api/v1/hello',
  access: { audience: 'public' },
  response: z.object({ ok: z.boolean() }),
});

let t: TestDatabase;
let tenant: TestTenant;
let app: FastifyInstance;
const cache = createMemoryCache();
let session: TenantIdentity | null;
let platform: PlatformIdentity | null;
let snapshot: EntitlementSnapshot;
let handled: string[];

const ok = async () => ({ ok: true, lot: 'L1' });
const seen =
  <T>(id: string, result: () => Promise<T>) =>
  async () => {
    handled.push(id);
    return result();
  };
const module: ApiModule = {
  name: 'test',
  routes: [
    route(open, seen('open', ok)),
    route(read, async (input, ctx) => ({ limit: input.query.limit, dossierId: ctx.dossierId })),
    route(closed, seen('closed', ok)),
    route(avoir, seen('avoir', ok)),
    route(exports_, seen('export', ok)),
    route(broken, async () => {
      throw new Error('secret detail');
    }),
    routeOnce(create, async (input, ctx, tx) => {
      handled.push('create');
      const unit = await tx.unit.create({
        data: {
          tenantId: ctx.tenantId,
          code: input.body.code,
          nameFr: 'x',
          nameAr: 'x',
          dimension: 'COUNT',
        },
      });
      if (input.body.fail === 'before') throw new AppError('resource.invalid_state');
      if (input.body.fail === 'answer') return { id: 5 as unknown as string };
      return { id: unit.id };
    }),
    route(vendor, async () => ({ ok: true })),
    route(hello, async (_input, ctx) => {
      ctx.reply.cookie('__Host-test', 'v', 60);
      return { ok: true };
    }),
  ],
};

const identity = (over: Partial<TenantIdentity> = {}): TenantIdentity => ({
  tenantId: tenant.tenantId,
  userId: tenant.userId,
  username: 'owner',
  sessionId: 's',
  locale: 'fr',
  isTenantOwner: true,
  mustChangePassword: false,
  dossiers: new Map([[tenant.dossierId, new Set([permission])]]),
  defaultDossierId: tenant.dossierId,
  impersonation: null,
  ...over,
});
const impersonation = {
  sessionId: 'i',
  platformUserId: 'p',
  agent: 'Support',
  reason: 'Ticket 42',
  expiresAt: new Date('2100-01-01'),
};

beforeAll(async () => {
  t = await createTestDatabase();
  tenant = await createTenant(t);
  app = await buildServer({
    config: {
      publicUrl: 'https://zaki.test',
      trustedProxies: ['loopback'],
      logLevel: 'silent',
      key: () => Buffer.alloc(32, 1),
    },
    db: t.db,
    cache,
    sessions: { readTenant: async () => session, readPlatform: async () => platform },
    snapshots: { current: async () => snapshot },
    drainMs: 200,
    modules: [module],
  });
});
afterAll(async () => {
  await app?.close();
  await t?.close();
});
beforeEach(() => {
  handled = [];
  session = identity();
  platform = null;
  snapshot = {
    ...UNGATED,
    tenantId: tenant.tenantId,
    revision: 'rev-7',
    modules: { ...UNGATED.modules, batch_fefo: false },
  };
});

const call = async (method: 'GET' | 'POST', url: string, more: Partial<InjectOptions> = {}) => {
  const res = await app.inject({ method, url, ...more });
  return { status: res.statusCode, body: res.body ? res.json() : null, headers: res.headers };
};
const post = (url: string, payload: object, headers: Record<string, string> = {}) =>
  call('POST', url, { payload, headers });
const code = (r: { status: number; body: { code?: string } | null }) => [r.status, r.body?.code];

describe('a closed feature', () => {
  /** Everything a caller can observe, except the random request id. */
  const visible = ({ status, body: b, headers }: Awaited<ReturnType<typeof call>>) => {
    const rest = { ...headers, date: '', 'content-length': '' };
    return { status, body: { ...b, requestId: 0 }, headers: rest };
  };
  const id = '01980000-0000-7000-8000-000000000001';
  const same = async (send: (path: string) => ReturnType<typeof call>) => {
    const real = visible(await send(`closed/${id}`));
    expect(real).toEqual(visible(await send(`nothing/${id}`)));
    return real;
  };

  it('answers exactly like an address that does not exist', async () => {
    const real = await same((p) => post(`/api/v1/${p}`, { name: 'x' }));
    expect(real.status).toBe(404);
    expect(handled).toEqual([]);
  });
  it('does so with an invalid body, malformed JSON or an unknown content type', async () => {
    await same((p) => post(`/api/v1/${p}`, { wrong: 1 }));
    await same((p) => post(`/api/v1/${p}`, { name: 'x'.repeat(3_000_000) }));
    for (const type of ['application/json', 'text/csv']) {
      await same((p) =>
        call('POST', `/api/v1/${p}`, { payload: '{"a"', headers: { 'content-type': type } }),
      );
    }
  });
  it('does so without a session, without the permission and with another method', async () => {
    session = identity({ dossiers: new Map([[tenant.dossierId, new Set()]]) });
    expect((await same((p) => post(`/api/v1/${p}`, {}))).status).toBe(404);
    await same((p) => call('GET', `/api/v1/${p}`));
    session = null;
    expect((await same((p) => post(`/api/v1/${p}`, {}))).status).toBe(401);
  });
  it('does so while the password is expired or the tenant is archived', async () => {
    session = identity({ mustChangePassword: true });
    await same((p) => post(`/api/v1/${p}`, {}));
    session = identity();
    snapshot = { ...snapshot, lifecycle: 'ARCHIVED' };
    await same((p) => post(`/api/v1/${p}`, {}));
  });
  it('is missing from the API documentation until it is opened', async () => {
    const paths = async () =>
      Object.keys((await call('GET', '/api/v1/openapi.json')).body.paths as object);
    expect(await paths()).not.toContain('/api/v1/closed/{id}');
    expect(JSON.stringify((await call('GET', '/api/v1/openapi.json')).body)).not.toContain('lot');
    snapshot = { ...snapshot, modules: UNGATED.modules };
    expect(await paths()).toContain('/api/v1/closed/{id}');
    expect(await paths()).not.toContain('/platform/v1/owner');
  });
  it('works once it is opened', async () => {
    snapshot = { ...snapshot, modules: UNGATED.modules };
    expect((await post(`/api/v1/closed/${id}`, { name: 'x', lot: 'L' })).body).toEqual({
      ok: true,
      lot: 'L1',
    });
  });
});

describe('fields', () => {
  it('are removed from answers and refused by name in requests when closed', async () => {
    expect((await post('/api/v1/open', { name: 'x' })).body).toEqual({ ok: true });
    const refused = await post('/api/v1/open', { name: 'x', lot: 'L' });
    expect(code(refused)).toEqual([400, 'request.invalid']);
    expect(refused.body.fields).toEqual([{ path: 'lot', code: 'unrecognized_keys' }]);
    // The same answer as for a field that has never existed.
    expect((await post('/api/v1/open', { name: 'x', zzz: 1 })).body.fields).toEqual([
      { path: 'zzz', code: 'unrecognized_keys' },
    ]);
  });
  it('are converted and get their defaults', async () => {
    expect((await call('GET', '/api/v1/read')).body.limit).toBe(10);
    expect((await call('GET', '/api/v1/read?limit=3')).body.limit).toBe(3);
    expect(code(await call('GET', '/api/v1/read?limt=3'))).toEqual([400, 'request.invalid']);
  });
});

describe('a body', () => {
  const raw = async (payload: string, type = 'application/json') =>
    (await call('POST', '/api/v1/open', { payload, headers: { 'content-type': type } })).body
      .fields?.[0]?.code;
  it('must be small, valid JSON', async () => {
    expect(await raw('{"name":"x"}', 'application/json; charset=utf-8')).toBeUndefined();
    expect(await raw('{"name"')).toBe('malformed_json');
    expect(await raw('{"name":"x","__proto__":{}}')).toBe('malformed_json');
    expect(await raw('{"name":"x"}', 'text/plain')).toBe('content_type');
    expect(await raw(JSON.stringify({ name: 'x'.repeat(3_000_000) }))).toBe('too_large');
    expect(await raw('')).toBe('invalid_type');
  });
});

describe('a request', () => {
  it('needs a session, then the permission', async () => {
    session = null;
    expect(code(await call('GET', '/api/v1/read'))).toEqual([401, 'auth.unauthenticated']);
    session = identity({ dossiers: new Map([[tenant.dossierId, new Set()]]) });
    expect(code(await post('/api/v1/open', { name: 'x' }))).toEqual([403, 'auth.forbidden']);
    expect(handled).toEqual([]);
  });
  it('carries the entitlement revision in its answer, also in a 404', async () => {
    const h = 'x-entitlements-version';
    expect((await call('GET', '/api/v1/read')).headers[h]).toBe('rev-7');
    expect((await call('GET', '/api/v1/nothing')).headers[h]).toBe('rev-7');
  });
  it('cannot name a company of someone else', async () => {
    const other = { 'x-dossier-id': '01980000-0000-7000-8000-000000000009' };
    expect(code(await call('GET', '/api/v1/read', { headers: other }))[0]).toBe(404);
    const mine = { 'x-dossier-id': tenant.dossierId };
    expect((await call('GET', '/api/v1/read', { headers: mine })).body.dossierId).toBe(
      tenant.dossierId,
    );
  });
  it('uses the permissions of the company it names', async () => {
    const second = '01980000-0000-7000-8000-000000000002';
    session = identity({
      dossiers: new Map([
        [tenant.dossierId, new Set([permission])],
        [second, new Set()],
      ]),
    });
    expect((await call('GET', '/api/v1/read')).status).toBe(200);
    expect(
      (await call('GET', '/api/v1/read', { headers: { 'x-dossier-id': second } })).status,
    ).toBe(403);
  });
  it('from another site is refused', async () => {
    const from = (origin: string) => post('/api/v1/open', { name: 'x' }, { origin });
    expect((await from('https://zaki.test')).status).toBe(200);
    expect((await from('https://evil.test')).status).toBe(403);
    expect((await from('null')).status).toBe(403);
  });
  it('must wait for a password change when one is due', async () => {
    session = identity({ mustChangePassword: true });
    expect(code(await call('GET', '/api/v1/read'))).toEqual([403, 'auth.password_change_required']);
    expect((await call('GET', '/api/v1/export')).status).toBe(200);
  });
  it('hides the cause of an unexpected error', async () => {
    const r = await call('GET', '/api/v1/broken');
    expect(code(r)).toEqual([500, 'server.unexpected']);
    expect(JSON.stringify(r.body)).not.toContain('secret');
    expect(r.headers['content-type']).toContain('application/problem+json');
  });
  it('sets protected cookies only', async () => {
    const cookie = String((await call('POST', '/api/v1/hello')).headers['set-cookie']);
    for (const part of ['Secure', 'HttpOnly', 'SameSite=Strict', 'Path=/', 'Max-Age=60']) {
      expect(cookie).toContain(part);
    }
  });
});

describe('restricted tenants and support sessions', () => {
  const statuses = async () => ({
    read: (await call('GET', '/api/v1/read')).status,
    write: (await post('/api/v1/open', { name: 'x' })).status,
    avoir: (await call('POST', '/api/v1/avoir')).status,
    export: (await call('GET', '/api/v1/export')).status,
  });
  it('READ_ONLY reads, exports and corrects', async () => {
    snapshot = { ...snapshot, lifecycle: 'READ_ONLY' };
    expect(await statuses()).toEqual({ read: 200, write: 403, avoir: 200, export: 200 });
  });
  it('ARCHIVED only exports', async () => {
    snapshot = { ...snapshot, lifecycle: 'ARCHIVED' };
    expect(await statuses()).toEqual({ read: 403, write: 403, avoir: 403, export: 200 });
  });
  it('support looks and never writes', async () => {
    session = identity({ impersonation });
    expect(await statuses()).toEqual({ read: 200, write: 403, avoir: 403, export: 200 });
  });
});

describe('the control plane', () => {
  it('needs its own session and the role', async () => {
    expect((await call('GET', '/platform/v1/owner')).status).toBe(401);
    platform = {
      platformUserId: 'p',
      sessionId: 's',
      email: 'a@b.dz',
      fullName: 'A',
      role: 'SUPPORT',
    };
    expect((await call('GET', '/platform/v1/owner')).status).toBe(403);
    platform = { ...platform, role: 'OWNER' };
    expect((await call('GET', '/platform/v1/owner')).status).toBe(200);
  });
});

describe('an idempotent request', () => {
  const units = async (c: string) =>
    (await t.sql('SELECT 1 FROM units WHERE code = $1', [c])).length;
  const send = (c: string, key: string, more: object = {}) =>
    post('/api/v1/units', { code: c, ...more }, { 'idempotency-key': key });

  it('needs a key', async () => {
    expect(code(await post('/api/v1/units', { code: 'A0' }))).toEqual([
      400,
      'request.idempotency_key_required',
    ]);
    expect(handled).toEqual([]);
  });
  it('runs once and repeats its first answer', async () => {
    const first = await send('A1', 'key-000001');
    const again = await send('A1', 'key-000001');
    expect(first.status).toBe(201);
    expect([again.status, again.body]).toEqual([first.status, first.body]);
    expect(handled).toEqual(['create']);
    expect(await units('A1')).toBe(1);
  });
  it('runs once when ten copies arrive together', async () => {
    const all = await Promise.all(Array.from({ length: 10 }, () => send('A2', 'key-000002')));
    expect(all.map((r) => r.status)).toEqual(Array(10).fill(201));
    expect(new Set(all.map((r) => r.body.id)).size).toBe(1);
    expect(await units('A2')).toBe(1);
  });
  it('refuses a used key with other content or by another user', async () => {
    await send('A3', 'key-000003');
    expect(code(await send('A4', 'key-000003'))).toEqual([409, 'request.idempotency_key_reused']);
    const other = await t.insert('users', {
      id: '01980000-0000-7000-8000-0000000000aa',
      tenant_id: tenant.tenantId,
      username: 'second',
      full_name: 'Second',
      password_hash: '!',
    });
    session = identity({ userId: String(other.id) });
    expect((await send('A3', 'key-000003')).status).toBe(409);
  });
  it('leaves nothing behind when it fails, so the key can be used again', async () => {
    expect((await send('A5', 'key-000005', { fail: 'before' })).status).toBe(409);
    expect(await units('A5')).toBe(0);
    expect((await send('A5', 'key-000005')).status).toBe(201);
  });
  it('is rolled back when its answer does not match the contract', async () => {
    expect((await send('A6', 'key-000006', { fail: 'answer' })).status).toBe(500);
    expect(await units('A6')).toBe(0);
  });
  it('cannot be bound without its protection', () => {
    expect(() => route(create, async () => ({ id: '' }))).toThrow('routeOnce');
    expect(() => routeOnce(open, async () => ({ ok: true }))).toThrow('route');
  });
});

describe('health', () => {
  it('reports the database and the cache', async () => {
    expect((await call('GET', '/health/live')).status).toBe(200);
    expect((await call('GET', '/health/ready')).status).toBe(200);
  });
});

describe('signals', () => {
  it('reach the open screens of one tenant', async () => {
    const address = await app.listen({ port: 0, host: '127.0.0.1' });
    const stop = new AbortController();
    const res = await fetch(`${address}/api/v1/signals`, { signal: stop.signal });
    const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
    expect((await reader.read()).value).toBe('event: hello\ndata: rev-7\n\n');
    await cache.publish('signal:another-tenant', 'entitlements');
    await cache.publish(`signal:${tenant.tenantId}`, 'entitlements');
    expect((await reader.read()).value).toBe('event: signal\ndata: entitlements\n\n');
    // A connection that never sends a request, as browsers open in advance.
    const { port, hostname } = new URL(address);
    const unused = connect(Number(port), hostname);
    await once(unused, 'connect');
    // A restart waits neither for it nor for the stream.
    await app.close();
    expect((await reader.read()).done).toBe(true);
    stop.abort();
  });
});
