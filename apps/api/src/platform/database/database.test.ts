import { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createTenant,
  createTestDatabase,
  type TestDatabase,
  type TestTenant,
} from '../../testing/index.js';
import { createDatabase } from './index.js';

let t: TestDatabase;
let a: TestTenant;
let b: TestTenant;
beforeAll(async () => {
  t = await createTestDatabase();
  a = await createTenant(t);
  b = await createTenant(t);
});
afterAll(() => t?.close());
const unit = (code: string) => ({ code, nameFr: 'x', nameAr: 'x', dimension: 'COUNT' as const });

describe('withTenant', () => {
  it('commits, and rolls back when the work throws', async () => {
    await t.db.withTenant(a, (tx) =>
      tx.unit.create({ data: { tenantId: a.tenantId, ...unit('U1') } }),
    );
    await expect(
      t.db.withTenant(a, async (tx) => {
        await tx.unit.create({ data: { tenantId: a.tenantId, ...unit('U2') } });
        throw new Error('no');
      }),
    ).rejects.toThrow('no');
    expect(await t.db.withTenant(a, (tx) => tx.unit.findMany({ select: { code: true } }))).toEqual([
      { code: 'U1' },
    ]);
  });
  it('keeps parallel transactions of two tenants apart', async () => {
    const read = (x: TestTenant) =>
      t.db.withTenant(x, async (tx) => {
        await tx.$queryRaw`SELECT pg_sleep(0.01)::text`;
        return (await tx.user.findMany()).map((u) => u.tenantId);
      });
    const all = await Promise.all(Array.from({ length: 20 }, (_, i) => read(i % 2 ? a : b)));
    all.forEach((ids, i) => expect(ids).toEqual([(i % 2 ? a : b).tenantId]));
  });
  it('stops raw SQL at the tenant border', async () => {
    const rows = await t.db.withTenant(
      a,
      (tx) => tx.$queryRaw<{ tenant_id: string }[]>`SELECT tenant_id FROM users`,
    );
    expect(rows).toEqual([{ tenant_id: a.tenantId }]);
  });
  it('refuses a scope that is not a tenant id', async () => {
    await expect(t.db.withTenant({ tenantId: '' }, async () => 1)).rejects.toThrow('tenant id');
  });
  it('gives a support session a role that cannot write', async () => {
    const scope = { ...a, identity: { impersonation: { reason: 'x' } } };
    expect(await t.db.withTenant(scope, (tx) => tx.user.count())).toBe(1);
    await expect(
      t.db.withTenant(scope, (tx) =>
        tx.unit.create({ data: { tenantId: a.tenantId, ...unit('U3') } }),
      ),
    ).rejects.toThrow();
    // Asking PostgreSQL for a writable transaction does not help either.
    const client = new Client({ connectionString: t.url('readonly') });
    await client.connect();
    await client.query('BEGIN READ WRITE');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [a.tenantId]);
    await expect(client.query(`UPDATE users SET full_name = 'x'`)).rejects.toThrow(
      'permission denied',
    );
    await client.end();
  });
  it('refuses a support session when the read-only role is missing', async () => {
    const plain = createDatabase({ app: t.url('app') });
    await expect(plain.withTenant({ ...a, readOnly: true }, async () => 1)).rejects.toThrow(
      'read-only',
    );
    await expect(plain.withPlatform(async () => 1)).rejects.toThrow('platform');
    await plain.close();
  });
});

describe('the control plane', () => {
  it('sees business data only for the tenant it opens', async () => {
    const [none, one] = await t.db.withPlatform(async (tx) => {
      const before = await tx.user.count();
      await t.db.setTenant(tx, b.tenantId);
      return [before, (await tx.user.findMany()).map((u) => u.tenantId)];
    });
    expect(none).toBe(0);
    expect(one).toEqual([b.tenantId]);
  });
  it('finds a tenant by its slug before login', async () => {
    expect(await t.db.resolveTenant(a.slug)).toEqual({ tenantId: a.tenantId, status: 'TRIAL' });
    expect(await t.db.resolveTenant('nobody')).toBeNull();
  });
});
