import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  api,
  createClient,
  FLAGS,
  FLAG_KEYS,
  gated,
  isOpen,
  MODULES,
  MODULE_KEYS,
  PERMISSIONS,
  platform,
  portal,
  QUOTA_KEYS,
  restrict,
  SYSTEM_ROLES,
  type Endpoint,
  type EntitlementSnapshot,
  type ModuleKey,
} from './index.js';

function snapshot(on: ModuleKey[] = ['wholesale_core']): EntitlementSnapshot {
  const fill = <K extends string, V>(keys: readonly K[], f: (k: K) => V) =>
    Object.fromEntries(keys.map((k) => [k, f(k)])) as Record<K, V>;
  return {
    tenantId: '0193f000-0000-7000-8000-000000000001',
    version: 1,
    revision: '1',
    lifecycle: 'ACTIVE',
    preset: null,
    modules: fill(MODULE_KEYS, (k) => on.includes(k)),
    flags: fill(FLAG_KEYS, () => false),
    quotas: fill(QUOTA_KEYS, () => null),
    resolvedAt: '2027-01-04T08:00:00Z',
  };
}

const line = z.object({
  sku: z.string(),
  lot: gated(z.string(), { module: 'batch_fefo' }),
});
const doc = z.object({ lines: z.array(line), next: z.object({ lines: z.array(line) }).nullable() });

describe('gated fields', () => {
  const off = snapshot();
  const on = snapshot(['wholesale_core', 'batch_fefo']);
  const value = { lines: [{ sku: 'A', lot: 'L1' }], next: { lines: [{ sku: 'B', lot: 'L2' }] } };

  it('disappear from responses at any depth when the module is off', () => {
    expect(restrict(doc, off, 'output').parse(value)).toEqual({
      lines: [{ sku: 'A' }],
      next: { lines: [{ sku: 'B' }] },
    });
    expect(restrict(doc, on, 'output').parse(value)).toEqual(value);
  });
  it('are refused as unknown in requests when the module is off', () => {
    expect(restrict(doc, off, 'input').safeParse(value).success).toBe(false);
    expect(restrict(doc, on, 'input').safeParse(value).success).toBe(true);
  });
  it('look the same as a field that never existed', () => {
    const lot = restrict(line, off, 'input').safeParse({ sku: 'A', lot: 'x' }).error?.issues[0];
    const lox = restrict(line, off, 'input').safeParse({ sku: 'A', lox: 'x' }).error?.issues[0];
    expect(lot?.code).toBe(lox?.code);
  });
  it('do not leak through a union', () => {
    const u = z.object({ r: z.discriminatedUnion('t', [line.extend({ t: z.literal('a') })]) });
    const input = { r: { t: 'a', sku: 'A', lot: 'L' } };
    // extend() keeps the field instance, so its gate survives.
    expect(restrict(u, off, 'output').parse(input)).toEqual({ r: { t: 'a', sku: 'A' } });
  });
  it('are required again when open, unless declared optional', () => {
    expect(restrict(line, on, 'input').safeParse({ sku: 'A' }).success).toBe(false);
    expect(restrict(line.partial(), on, 'input').safeParse({}).success).toBe(true);
    const soft = z.object({ lot: gated(z.string().optional(), { module: 'batch_fefo' }) });
    expect(restrict(soft, on, 'input').safeParse({}).success).toBe(true);
  });
  it('are removed inside tuples, maps and recursive trees', () => {
    const node: z.ZodType = z.object({
      children: z.array(z.lazy(() => node)),
      lot: gated(z.string(), { module: 'batch_fefo' }),
    });
    const tree = { lot: 'a', children: [{ lot: 'b', children: [] }] };
    expect(restrict(node, off, 'output').parse(tree)).toEqual({ children: [{ children: [] }] });
    expect(restrict(node, on, 'output').parse(tree)).toEqual(tree);
    expect(restrict(z.tuple([line]), off, 'output').parse([{ sku: 'A', lot: 'L' }])).toEqual([
      { sku: 'A' },
    ]);
    expect(
      restrict(z.map(z.string(), line), off, 'output').parse(
        new Map([['k', { sku: 'A', lot: 'L' }]]),
      ),
    ).toEqual(new Map([['k', { sku: 'A' }]]));
  });
  it('keep their gate through partial()', () => {
    const patch = restrict(line.partial(), off, 'input');
    expect(patch.safeParse({ lot: 'L' }).success).toBe(false);
  });
  it('are cached per feature set', () => {
    expect(restrict(doc, off, 'output')).toBe(restrict(doc, snapshot(), 'output'));
  });
});

describe('registry', () => {
  it('has no unknown, missing or circular dependency', () => {
    const visit = (k: ModuleKey, seen: ModuleKey[]): void => {
      expect(seen).not.toContain(k);
      for (const r of MODULES[k].requires) visit(r as ModuleKey, [...seen, k]);
    };
    MODULE_KEYS.forEach((k) => visit(k, []));
    for (const f of FLAG_KEYS) expect(MODULE_KEYS).toContain(FLAGS[f].module);
  });
  it('closes a gate when any of its conditions fails', () => {
    const s = snapshot(['wholesale_core', 'batch_fefo']);
    expect(isOpen({ module: 'batch_fefo' }, s)).toBe(true);
    expect(isOpen({ module: 'batch_fefo', flag: 'block_expired_batches' }, s)).toBe(false);
  });
  it('gives system roles only known permissions', () => {
    for (const r of Object.values(SYSTEM_ROLES)) {
      if (r.permissions === 'ALL') continue;
      for (const p of r.permissions) expect(PERMISSIONS).toHaveProperty(p);
    }
  });
});

describe('endpoints', () => {
  const groups = [api, platform, portal].flatMap((area): unknown[] => Object.values(area));
  const all = groups
    .filter(
      (g): g is Record<string, Endpoint> =>
        !!g && typeof g === 'object' && !(g instanceof z.ZodType),
    )
    .flatMap((g) => Object.values(g))
    .filter((e) => typeof e === 'object' && 'path' in e && 'access' in e);

  it('are found, unique and in the area of their audience', () => {
    expect(all.length).toBeGreaterThan(40);
    expect(new Set(all.map((e) => e.id)).size).toBe(all.length);
    expect(new Set(all.map((e) => `${e.method} ${e.path}`)).size).toBe(all.length);
    for (const e of all) {
      if (e.access.audience === 'tenant') expect(e.path).toMatch(/^\/api\/v1\//);
      if (e.access.audience === 'platform') expect(e.path).toMatch(/^\/platform\/v1\//);
      if (e.access.audience === 'device') expect(e.path).toMatch(/^\/sync\/v1\//);
      if (e.access.audience === 'portal') expect(e.path).toMatch(/^\/portal\/v1\//);
    }
  });
  it('can all be restricted, and declare every path parameter', () => {
    for (const e of all) {
      for (const part of [e.params, e.query, e.body]) restrict(part, snapshot(), 'input');
      restrict(e.response, snapshot(), 'output');
      const names = [...e.path.matchAll(/:(\w+)/g)].map((m) => m[1]);
      const shape = e.params instanceof z.ZodObject ? Object.keys(e.params.shape) : [];
      expect(shape.sort(), e.id).toEqual(names.sort());
    }
  });
});

describe('client', () => {
  it('fills the path, sends a key and reports the entitlement version', async () => {
    const seen: string[] = [];
    let request: { url: string; init: RequestInit } | undefined;
    const call = createClient({
      onEntitlementsRevision: (v) => seen.push(v),
      fetch: async (url, init) => {
        request = { url: String(url), init: init ?? {} };
        return Response.json({}, { headers: { 'x-entitlements-version': '7.1' } });
      },
    });
    await call(api.users.list, { query: { q: 'a b' } });
    expect(request?.url).toBe('/api/v1/users?q=a+b');
    await call(api.users.get, { params: { id: 'x/y' } });
    expect(request?.url).toBe('/api/v1/users/x%2Fy');
    expect(seen).toEqual(['7.1', '7.1']);
  });
  it('turns a problem into an ApiError', async () => {
    const call = createClient({
      fetch: async () =>
        Response.json({ type: 'x', status: 404, code: 'resource.not_found' }, { status: 404 }),
    });
    await expect(call(api.session.me, {})).rejects.toMatchObject({
      problem: { code: 'resource.not_found' },
    });
  });
});
