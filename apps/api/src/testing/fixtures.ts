import type { TestDatabase } from './database.js';

export interface TestTenant {
  readonly tenantId: string;
  readonly slug: string;
  readonly dossierId: string;
  readonly userId: string;
}

let count = 0;

/** A tenant with one company and one user. The password hash matches no password. */
export async function createTenant(
  t: TestDatabase,
  tenant: Record<string, unknown> = {},
): Promise<TestTenant> {
  count += 1;
  const slug = `tenant-${count}`;
  const [wilaya] = await t.sql<{ id: string }>('SELECT id FROM wilayas ORDER BY code LIMIT 1');
  const id = async (table: string, row: Record<string, unknown>) =>
    String((await t.insert(table, { id: await newId(t), ...row })).id);
  const tenantId = await id('tenants', { slug, display_name: `Tenant ${count}`, ...tenant });
  const dossierId = await id('dossiers', {
    tenant_id: tenantId,
    code: 'MAIN',
    legal_name: `SARL Tenant ${count}`,
    legal_form: 'SARL',
    rc: '16/00-0000001B27',
    nif: `0016${String(count).padStart(11, '0')}`,
    nis: '001616010000001',
    ai: '16010000001',
    address: '1 rue Didouche Mourad, Alger',
    wilaya_id: wilaya?.id,
    is_default: true,
  });
  const userId = await id('users', {
    tenant_id: tenantId,
    username: 'owner',
    full_name: 'Tenant Owner',
    password_hash: '!',
    status: 'ACTIVE',
    is_tenant_owner: true,
    must_change_password: false,
  });
  return { tenantId, slug: String(tenant.slug ?? slug), dossierId, userId };
}

export async function newId(t: TestDatabase): Promise<string> {
  const [row] = await t.sql<{ id: string }>('SELECT uuidv7()::text AS id');
  if (!row) throw new Error('uuidv7() returned nothing');
  return row.id;
}
