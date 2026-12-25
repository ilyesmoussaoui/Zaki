import {
  FLAG_KEYS,
  MODULE_KEYS,
  QUOTA_KEYS,
  type EntitlementSnapshot,
  type ModuleKey,
} from '@zaki/contracts';
import { afterAll, beforeAll, expect, it } from 'vitest';
import {
  createTenant,
  createTestDatabase,
  type TestDatabase,
  type TestTenant,
} from '../../../testing/index.js';
import { provisionTreasury } from '../index.js';

let t: TestDatabase;
beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(() => t.close());

const every = <K extends string, V>(keys: readonly K[], value: (key: K) => V) =>
  Object.fromEntries(keys.map((key) => [key, value(key)])) as Record<K, V>;
const now = new Date('2026-06-15T09:00:00.000Z');
const open = (company: TestTenant, modules: readonly ModuleKey[]) => {
  const { tenantId, dossierId } = company;
  const snapshot: EntitlementSnapshot = {
    tenantId,
    version: 1,
    revision: '1',
    lifecycle: 'ACTIVE',
    preset: null,
    modules: every(MODULE_KEYS, (key) => modules.includes(key)),
    flags: every(FLAG_KEYS, () => false),
    quotas: every(QUOTA_KEYS, () => null),
    resolvedAt: now.toISOString(),
  };
  return t.db.withPlatform(async (tx) => {
    await t.db.setTenant(tx, tenantId);
    await provisionTreasury(tx, { tenantId, dossierId, snapshot, now });
  });
};
const accounts = ({ tenantId }: TestTenant) =>
  t.sql('SELECT code, name FROM treasury_accounts WHERE tenant_id = $1', [tenantId]);
const categories = ({ tenantId }: TestTenant) =>
  t.sql('SELECT code, gl_account_code AS gl FROM expense_categories WHERE tenant_id = $1', [
    tenantId,
  ]);

it('gives a new company one cashbox and its categories, once', async () => {
  const company = await createTenant(t);
  await open(company, ['wholesale_core']);
  await open(company, ['wholesale_core']);
  expect(await accounts(company)).toEqual([{ code: 'CAISSE1', name: 'Caisse 1' }]);
  const rows = await categories(company);
  expect(rows).toHaveLength(13);
  expect(rows).toContainEqual({ code: 'SALAIRE', gl: '631' });
});

it('counts wages once when payroll already does', async () => {
  const company = await createTenant(t);
  await open(company, ['wholesale_core', 'payroll_hr']);
  expect(await categories(company)).toContainEqual({ code: 'SALAIRE', gl: '421' });
});

it('leaves a company that has its own as it is', async () => {
  const company = await createTenant(t);
  await t.sql(
    `INSERT INTO treasury_accounts (tenant_id, dossier_id, id, code, name, kind, currency_code)
     VALUES ($1, $2, gen_random_uuid(), 'CPT', 'Comptoir', 'CASHBOX', 'DZD')`,
    [company.tenantId, company.dossierId],
  );
  await t.sql(
    `INSERT INTO expense_categories (tenant_id, id, code, name_fr)
     VALUES ($1, gen_random_uuid(), 'GAZOIL', 'Gazoil')`,
    [company.tenantId],
  );
  await open(company, ['wholesale_core']);
  expect(await accounts(company)).toEqual([{ code: 'CPT', name: 'Comptoir' }]);
  expect(await categories(company)).toEqual([{ code: 'GAZOIL', gl: null }]);
});
