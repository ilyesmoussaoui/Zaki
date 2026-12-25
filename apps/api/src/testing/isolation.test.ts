import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, escapeIdentifier as name } from 'pg';
import { Prisma, TenantMismatchError } from '../platform/database/index.js';
import { createTestDatabase, type TestDatabase } from './index.js';

/**
 * Puts one row per tenant into every table that belongs to a tenant, then tries to reach
 * tenant B from tenant A. Tables come from the catalog, so a new table is covered at once.
 */
const A = '00000000-0000-7000-8000-00000000000a';
const B = '00000000-0000-7000-8000-00000000000b';

/** Tables shared by all tenants on purpose. A new table must be added here or get a policy. */
const GLOBAL_TABLES = [
  'communes',
  'currencies',
  'legal_contribution_rates',
  'legal_g50_lines',
  'legal_irg_brackets',
  'legal_parameters',
  'legal_payment_modes',
  'legal_rulesets',
  'legal_stamp_brackets',
  'legal_tva_rates',
  'license_revocations',
  'license_signing_keys',
  'micro_flags',
  'module_dependencies',
  'modules',
  'permissions',
  'plan_prices',
  'plans',
  'platform_sessions',
  'platform_users',
  'preset_flags',
  'preset_modules',
  'preset_quotas',
  'presets',
  'quota_definitions',
  'wilayas',
];

interface Table {
  readonly table: string;
  /** `tenant_id`, or `id` for the tenants table itself. */
  readonly column: string;
}
let t: TestDatabase;
let app: Client;
let tables: Table[];

beforeAll(async () => {
  t = await createTestDatabase();
  tables = await t.sql<Table>(`
    SELECT c.relname AS table, CASE WHEN c.relname = 'tenants' THEN 'id' ELSE 'tenant_id' END AS column
      FROM pg_class c
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
       AND (c.relname = 'tenants' OR EXISTS (
         SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'tenant_id' AND NOT a.attisdropped))
     ORDER BY 1`);
  await fillEveryTable();
  app = new Client({ connectionString: t.url('app') });
  await app.connect();
});
afterAll(async () => {
  await app?.end();
  await t?.close();
});

/** The rows only need a tenant, so the other rules of this throwaway copy are removed. */
async function fillEveryTable() {
  const client = new Client({ connectionString: t.url('superuser') });
  await client.connect();
  await client.query('SET session_replication_role = replica');
  await client.query(`DO $$ DECLARE c record; BEGIN
    FOR c IN SELECT conrelid::regclass AS t, conname FROM pg_constraint
              WHERE connamespace = 'public'::regnamespace AND contype IN ('c', 'x') LOOP
      EXECUTE format('ALTER TABLE %s DROP CONSTRAINT %I', c.t, c.conname);
    END LOOP; END $$`);
  const { rows: columns } = await client.query<{
    table: string;
    column: string;
    type: string;
    label: string | null;
  }>(`
    SELECT c.relname AS table, a.attname AS column, format_type(a.atttypid, NULL) AS type,
           (SELECT enumlabel FROM pg_enum e WHERE e.enumtypid = a.atttypid ORDER BY enumsortorder LIMIT 1) AS label
      FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
     WHERE c.relnamespace = 'public'::regnamespace AND c.relkind = 'r'
       AND a.attnum > 0 AND NOT a.attisdropped AND a.attnotnull AND a.attgenerated = '' AND a.attidentity = ''`);
  const sample = (type: string, label: string | null, n: number): unknown => {
    if (label !== null) return label;
    if (type === 'uuid') return `00000000-0000-7000-9000-00000000000${n}`;
    if (type.endsWith('[]')) return '{}';
    if (type === 'jsonb') return '{}';
    if (type === 'boolean') return false;
    if (type === 'date' || type.startsWith('timestamp')) return `2027-01-0${n}`;
    if (type === 'bytea') return Buffer.from([n]);
    // Text, characters and every kind of number accept a digit.
    return String(n);
  };
  for (const { table, column } of tables) {
    for (const [index, tenant] of [A, B].entries()) {
      const mine = columns.filter((c) => c.table === table);
      const values = mine.map((c) =>
        c.column === column ? tenant : sample(c.type, c.label, index + 1),
      );
      if (!mine.some((c) => c.column === column)) {
        // Nullable tenant, as in the vendor's own journal.
        mine.push({ table, column, type: 'uuid', label: null });
        values.push(tenant);
      }
      await client.query(
        `INSERT INTO ${name(table)} (${mine.map((c) => name(c.column)).join(', ')})
         VALUES (${mine.map((_, i) => `$${i + 1}`).join(', ')})`,
        values,
      );
    }
  }
  await client.end();
}

/** Runs as tenant A and always rolls back. Returns the SQLSTATE when the statement fails. */
async function asTenant(tenant: string | null, text: string, values: unknown[] = []) {
  await app.query('BEGIN');
  try {
    if (tenant) await app.query(`SELECT set_config('app.tenant_id', $1, true)`, [tenant]);
    const result = await app.query(text, values);
    return { count: result.rowCount ?? 0, rows: result.rows, code: null };
  } catch (error) {
    return { count: 0, rows: [], code: (error as { code?: string }).code ?? 'unknown' };
  } finally {
    await app.query('ROLLBACK');
  }
}
const DENIED = '42501';

describe('tenant isolation in PostgreSQL', () => {
  it('knows every table without a tenant', async () => {
    const rows = await t.sql<{ relname: string }>(`
      SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
         AND relname <> '_prisma_migrations' ORDER BY 1`);
    const owned = new Set(tables.map((x) => x.table));
    expect(rows.map((r) => r.relname).filter((r) => !owned.has(r))).toEqual(GLOBAL_TABLES);
    expect(tables.length).toBeGreaterThan(150);
  });

  it('forces a policy on every tenant table, also for its owner', async () => {
    const rows = await t.sql(
      `
      SELECT relname FROM pg_class
       WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname = ANY($1)
         AND NOT (relrowsecurity AND relforcerowsecurity)`,
      [tables.map((x) => x.table)],
    );
    expect(rows).toEqual([]);
  });

  it('lets no application role skip the policies', async () => {
    const rows = await t.sql(`
      SELECT rolname FROM pg_roles WHERE rolname LIKE 'zaki\\_%' AND (rolsuper OR rolbypassrls)`);
    expect(rows).toEqual([]);
  });

  it('shows tenant A its own row only, in every table', async () => {
    const wrong: string[] = [];
    let visible = 0;
    for (const { table, column } of tables) {
      const seen = await asTenant(A, `SELECT ${column} AS tenant FROM ${name(table)}`);
      if (seen.code === DENIED) continue;
      visible += 1;
      if (seen.code || seen.count !== 1 || seen.rows[0].tenant !== A) wrong.push(table);
    }
    expect(wrong).toEqual([]);
    expect(visible).toBeGreaterThan(150);
  });

  it('shows nothing when no tenant is set', async () => {
    const wrong: string[] = [];
    for (const { table } of tables) {
      const seen = await asTenant(null, `SELECT 1 FROM ${name(table)}`);
      if (seen.code !== DENIED && (seen.code || seen.count > 0)) wrong.push(table);
    }
    expect(wrong).toEqual([]);
  });

  it('cannot change, delete or give away rows across tenants', async () => {
    const wrong: string[] = [];
    for (const { table, column } of tables) {
      const q = name(table);
      const update = await asTenant(
        A,
        `UPDATE ${q} SET ${column} = ${column} WHERE ${column} = $1`,
        [B],
      );
      if (update.count > 0 || ![null, DENIED].includes(update.code)) wrong.push(`${table}: update`);
      const remove = await asTenant(A, `DELETE FROM ${q} WHERE ${column} = $1`, [B]);
      if (remove.count > 0 || ![null, DENIED].includes(remove.code)) wrong.push(`${table}: delete`);
      const give = await asTenant(A, `UPDATE ${q} SET ${column} = $1`, [B]);
      if (give.code === null) wrong.push(`${table}: give away`);
    }
    expect(wrong).toEqual([]);
  });

  it('cannot insert a row for another tenant', async () => {
    const wrong: string[] = [];
    // Triggers of the real schema could refuse first and hide a missing policy.
    await t.sql(`DO $$ DECLARE r text; BEGIN
      FOR r IN SELECT relname FROM pg_class WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' LOOP
        EXECUTE format('ALTER TABLE %I DISABLE TRIGGER ALL', r);
      END LOOP; END $$`);
    for (const { table } of tables) {
      const [row] = await t.sql<{ row: object }>(
        `SELECT to_jsonb(x) AS row FROM ${name(table)} x WHERE ${name(tables.find((x) => x.table === table)?.column ?? '')} = $1`,
        [B],
      );
      const generated = await t.sql<{ attname: string }>(
        `SELECT attname FROM pg_attribute WHERE attrelid = $1::regclass AND attnum > 0 AND NOT attisdropped AND attgenerated = ''`,
        [name(table)],
      );
      const list = generated.map((c) => name(c.attname)).join(', ');
      const added = await asTenant(
        A,
        `INSERT INTO ${name(table)} (${list}) OVERRIDING SYSTEM VALUE
         SELECT ${list} FROM jsonb_populate_record(NULL::${name(table)}, $1)`,
        [JSON.stringify(row?.row)],
      );
      if (added.code !== DENIED) wrong.push(`${table}: ${added.code}`);
    }
    expect(wrong).toEqual([]);
  });
});

describe('tenant isolation in the Prisma extension', () => {
  type Model = Record<string, (args?: object) => Promise<unknown>>;
  const models = Object.keys(Prisma.ModelName).filter((m) => {
    const fields = (Prisma as unknown as Record<string, object>)[`${m}ScalarFieldEnum`];
    return fields && 'tenantId' in fields;
  });
  const property = (m: string) => m.charAt(0).toLowerCase() + m.slice(1);
  /** Vendor-only tables answer "permission denied" to the application. */
  const denied = (error: unknown) => /permission denied/i.test(String(error));

  it('covers the same tables as the database', () => {
    expect(models.length).toBe(tables.length - 1);
  });

  it('reads only the current tenant, even when a query forgets the filter', async () => {
    const wrong: string[] = [];
    for (const model of models) {
      try {
        const rows = (await t.db.withTenant({ tenantId: A }, (tx) =>
          (tx as unknown as Record<string, Model>)[property(model)]!.findMany!(),
        )) as { tenantId: string }[];
        if (rows.length !== 1 || rows[0]?.tenantId !== A) wrong.push(model);
      } catch (error) {
        if (!denied(error)) throw error;
      }
    }
    expect(wrong).toEqual([]);
  });

  it('refuses a query that names another tenant', async () => {
    const wrong: string[] = [];
    for (const model of models) {
      for (const call of [
        (m: Model) => m.findMany!({ where: { tenantId: B } }),
        (m: Model) => m.updateMany!({ where: { tenantId: B }, data: {} }),
        (m: Model) => m.deleteMany!({ where: { tenantId: B } }),
        (m: Model) => m.createMany!({ data: [{ tenantId: B }] }),
      ]) {
        const error = await t.db
          .withTenant({ tenantId: A }, (tx) =>
            call((tx as unknown as Record<string, Model>)[property(model)]!),
          )
          .then(
            () => null,
            (e: unknown) => e,
          );
        if (!(error instanceof TenantMismatchError)) wrong.push(model);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('keeps nested filters from widening the scope', async () => {
    const rows = await t.db.withTenant({ tenantId: A }, (tx) =>
      tx.unit.findMany({ where: { OR: [{ tenantId: B }, { tenantId: A }] } }),
    );
    expect(rows.map((r) => r.tenantId)).toEqual([A]);
  });

  it('forgets the tenant when the transaction ends', async () => {
    await t.db.withTenant({ tenantId: A }, (tx) => tx.unit.count());
    expect(await t.db.withPlatform((tx) => tx.unit.count())).toBe(0);
  });
});
