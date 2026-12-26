import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  company,
  customer,
  startSuperAdmin,
  type Caller,
  type Harness,
} from './testing/harness.js';

/** Every module of the catalogue is built today. The next announced one must still be refused. */
const planned = vi.hoisted(() => new Set<string>());
vi.mock('@zaki/contracts', async (original) => ({
  ...(await original<typeof import('@zaki/contracts')>()),
  isPlanned: (key: string) => planned.has(key),
}));

let h: Harness;
let admin: Caller;
let owner: Caller;
let support: Caller;
beforeAll(async () => {
  h = await startSuperAdmin();
  [admin, owner, support] = [
    await h.signIn('ADMIN'),
    await h.signIn('OWNER'),
    await h.signIn('SUPPORT'),
  ];
});
afterAll(() => h.close());

const journal = (tenantId: string) =>
  h.t.sql<{ action: string; reason: string | null }>(
    'SELECT action, reason FROM platform_audit_logs WHERE tenant_id = $1 ORDER BY id',
    [tenantId],
  );

describe('opening an account', () => {
  it('creates company, head office, cloud node, owner and rights together', async () => {
    const { status, body } = await admin('POST', '/tenants', customer('atlas'));
    expect(status).toBe(201);
    expect(body.owner.username).toBe('patron');
    const login = await h.server.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      payload: { tenant: 'atlas', username: 'patron', password: body.owner.temporaryPassword },
    });
    expect(login.statusCode).toBe(200);
    expect(body.tenant).toMatchObject({
      status: 'TRIAL',
      preset: 'GROSSISTE_PRO',
      trialEndsAt: '2026-07-15T09:00:00.000Z',
      entitlementsVersion: 1,
      actions: expect.arrayContaining(['SUSPEND']),
      nodes: [expect.objectContaining({ kind: 'CLOUD', status: 'ACTIVE' })],
      dossiers: [expect.objectContaining({ code: 'MAIN', isDefault: true, warnings: [] })],
    });
    expect(body.tenant.usage).toMatchObject({ max_dossiers: 1, max_users: 1 });
    const offices = await h.t.sql(
      'SELECT is_head_office FROM establishments WHERE tenant_id = $1',
      [body.tenant.id],
    );
    expect(offices).toEqual([{ is_head_office: true }]);
    expect(h.published.some(([, message]) => message.includes(body.tenant.id))).toBe(true);
    expect((await journal(body.tenant.id)).map((e) => e.action)).toEqual([
      'super-admin.dossier.created',
      'super-admin.tenant.created',
    ]);
  });

  it('leaves nothing behind when a late step fails', async () => {
    const body = customer('half-done', { start: subscriptionTo('NO_SUCH_PLAN') });
    expect((await admin('POST', '/tenants', body)).status).toBe(400);
    expect(await h.t.sql("SELECT 1 FROM tenants WHERE slug = 'half-done'")).toEqual([]);
  });

  it('refuses a slug that is taken', async () => {
    await admin('POST', '/tenants', customer('taken'));
    const { status, body } = await admin('POST', '/tenants', customer('taken'));
    expect([status, body.code]).toEqual([409, 'resource.already_exists']);
  });

  it('saves a prospect first, then asks only for what is missing', async () => {
    const { slug, displayName, preset, owner: person } = customer('later');
    const saved = await admin('POST', '/tenants', {
      slug,
      displayName,
      preset,
      start: { kind: 'PROSPECT' },
    });
    expect(saved.body.tenant).toMatchObject({ status: 'PROSPECT', entitlementsVersion: null });
    const { id, version } = saved.body.tenant;
    const start = { kind: 'TRIAL', days: 14 };
    const missing = await admin('POST', `/tenants/${id}/open`, { version, start });
    expect(missing.body.fields).toEqual([{ path: 'dossier', code: 'required' }]);
    const opened = await admin('POST', `/tenants/${id}/open`, {
      version,
      start,
      dossier: company(),
      owner: person,
    });
    expect(opened.body.tenant).toMatchObject({ status: 'TRIAL', entitlementsVersion: 1 });
    const again = await admin('POST', `/tenants/${id}/open`, {
      version: opened.body.tenant.version,
      start,
    });
    expect(again.body.code).toBe('resource.invalid_state');
  });

  it('is closed to support staff', async () => {
    expect((await support('POST', '/tenants', customer('nope'))).status).toBe(403);
    expect((await support('GET', '/tenants')).status).toBe(200);
  });
});

function subscriptionTo(planCode: string) {
  return {
    kind: 'SUBSCRIPTION',
    subscription: {
      planCode,
      billingCycle: 'MONTHLY',
      amountHt: '9000.00',
      startsOn: '2026-06-01',
    },
  };
}

describe('status', () => {
  it('suspends, reactivates and archives, each with a reason', async () => {
    const created = (await admin('POST', '/tenants', customer('status'))).body.tenant;
    const path = `/tenants/${created.id}`;
    const move = async (action: string, version: number) =>
      admin('POST', `${path}/${action}`, { reason: `Motif du test ${action}`, version });

    const suspended = await move('suspend', created.version);
    expect(suspended.body).toMatchObject({
      status: 'SUSPENDED',
      suspensionReason: 'Motif du test suspend',
      entitlementsVersion: 2,
    });
    expect((await move('suspend', suspended.body.version)).body.code).toBe(
      'resource.invalid_state',
    );
    // Two administrators on the same page: the second one works on what they no longer see.
    expect((await move('reactivate', created.version)).body.code).toBe('resource.version_conflict');

    const back = await move('reactivate', suspended.body.version);
    expect(back.body).toMatchObject({ status: 'TRIAL', suspensionReason: null });
    const stopped = await move('suspend', back.body.version);
    const archived = await move('archive', stopped.body.version);
    expect(archived.body).toMatchObject({ status: 'ARCHIVED', actions: ['REACTIVATE'] });
    expect((await journal(created.id)).at(-1)).toMatchObject({ reason: 'Motif du test archive' });
  });
});

describe('companies of one customer', () => {
  it('counts places, and gives one back when a company is archived', async () => {
    const start = { kind: 'TRIAL', days: 30 };
    const preset = 'ENTERPRISE_SUR_MESURE';
    const { id } = (await admin('POST', '/tenants', customer('group', { start, preset }))).body
      .tenant;
    const preview = await admin('POST', `/tenants/${id}/entitlements/preview`, {
      quotas: { max_dossiers: { limit: 2 } },
    });
    await admin('PUT', `/tenants/${id}/entitlements`, {
      quotas: { max_dossiers: { limit: 2 } },
      previewToken: preview.body.previewToken,
      reason: 'Deux sociétés au contrat',
    });

    const second = await admin('POST', `/tenants/${id}/dossiers`, company({ code: 'IMPORT' }));
    expect(second.status).toBe(201);
    const full = await admin('POST', `/tenants/${id}/dossiers`, company({ code: 'THIRD' }));
    expect(full.body.code).toBe('quota.exceeded');

    const { tenant } = { tenant: (await admin('GET', `/tenants/${id}`)).body };
    const main = tenant.dossiers.find((d: { isDefault: boolean }) => d.isDefault);
    const close = (d: { id: string; version: number }) =>
      admin('POST', `/tenants/${id}/dossiers/${d.id}/archive`, {
        reason: 'Société dissoute en juin',
        version: d.version,
      });
    expect((await close(main)).body.code).toBe('resource.invalid_state');
    expect((await close(second.body)).body.archivedAt).not.toBeNull();
    const third = await admin('POST', `/tenants/${id}/dossiers`, company({ code: 'THIRD' }));
    expect(third.status).toBe(201);
  });

  it('warns about a NIF that another customer uses, without blocking', async () => {
    const nif = '001616999999999';
    await admin('POST', '/tenants', customer('nif-a', { dossier: company({ nif }) }));
    const b = await admin('POST', '/tenants', customer('nif-b', { dossier: company({ nif }) }));
    expect(b.status).toBe(201);
    expect(b.body.tenant.dossiers[0].warnings).toContainEqual({
      field: 'nif',
      code: 'nif_used_by_other_tenant',
    });
  });

  it('does not reach a company through another customer', async () => {
    const a = (await admin('POST', '/tenants', customer('wall-a'))).body.tenant;
    const b = (await admin('POST', '/tenants', customer('wall-b'))).body.tenant;
    const { status } = await admin('PATCH', `/tenants/${a.id}/dossiers/${b.dossiers[0].id}`, {
      legalName: 'Volé',
      reason: 'Tentative de test',
      version: b.dossiers[0].version,
    });
    expect(status).toBe(404);
  });
});

describe('the list', () => {
  it('pages without gaps or repeats, and searches by NIF', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const url: string = `/tenants?limit=3${cursor ? `&cursor=${cursor}` : ''}`;
      const { body } = await admin('GET', url);
      seen.push(...body.items.map((i: { slug: string }) => i.slug));
      cursor = body.nextCursor;
    } while (cursor);
    const [{ n } = { n: 0 }] = await h.t.sql<{ n: number }>(
      'SELECT count(*)::int AS n FROM tenants',
    );
    expect(seen).toHaveLength(n);
    expect(new Set(seen).size).toBe(n);
    const found = await admin('GET', '/tenants?q=001616999999999');
    expect(found.body.items.map((i: { slug: string }) => i.slug).sort()).toEqual([
      'nif-a',
      'nif-b',
    ]);
    expect((await admin('GET', '/tenants?cursor=zzz')).status).toBe(400);
  });
});

describe('rights', () => {
  let id: string;
  beforeAll(async () => {
    id = (await admin('POST', '/tenants', customer('rights'))).body.tenant.id;
  });
  const preview = (change: object) => admin('POST', `/tenants/${id}/entitlements/preview`, change);
  const apply = (change: object, previewToken: string) =>
    admin('PUT', `/tenants/${id}/entitlements`, {
      ...change,
      previewToken,
      reason: 'Demande du client',
    });

  it('previews without changing anything, then applies the same thing', async () => {
    const change = { modules: { payroll_hr: { state: 'ON' }, batch_fefo: { state: 'OFF' } } };
    const p = await preview(change);
    expect(p.body).toMatchObject({
      turnedOn: ['payroll_hr'],
      turnedOff: expect.arrayContaining(['batch_fefo', 'block_expired_batches']),
    });
    expect(
      await h.t.sql('SELECT 1 FROM tenant_module_overrides WHERE tenant_id = $1', [id]),
    ).toEqual([]);
    const done = await apply(change, p.body.previewToken);
    expect(done.status).toBe(200);
    expect(done.body.modules.payroll_hr).toMatchObject({
      enabled: true,
      layer: 'OVERRIDE',
      override: { state: 'ON', reason: 'Demande du client' },
    });
    expect(done.body.modules.multi_warehouse).toMatchObject({
      layer: 'PRESET',
      fromPreset: 'GROSSISTE_PRO',
    });
  });

  it('refuses a preview that is out of date or was for something else', async () => {
    const change = { flags: { enable_custom_fields: { state: 'ON' } } };
    const { previewToken } = (await preview(change)).body;
    const other = { flags: { allow_negative_stock: { state: 'ON' } } };
    expect((await apply(other, previewToken)).body.code).toBe('entitlements.preview_stale');
    await apply(other, (await preview(other)).body.previewToken);
    expect((await apply(change, previewToken)).body.code).toBe('entitlements.preview_stale');
  });

  it('names the module that is missing', async () => {
    const change = {
      modules: { cash_van_dsd: { state: 'ON' }, multi_warehouse: { state: 'OFF' } },
    };
    const p = await preview(change);
    expect(p.body.missingDependencies).toEqual([
      { module: 'cash_van_dsd', requires: 'multi_warehouse' },
    ]);
    const { body } = await apply(change, p.body.previewToken);
    expect(body).toMatchObject({ code: 'entitlements.dependency_missing' });
  });

  it('stops while another module reports work in progress', async () => {
    const change = { modules: { packaging_deposits: { state: 'OFF' } } };
    h.held.count = 4;
    const p = await preview(change);
    expect((await apply(change, p.body.previewToken)).body).toMatchObject({
      code: 'entitlements.preflight_blocked',
      params: { count: 4 },
    });
    h.held.count = 0;
  });

  it('never switches off the core, nor on a module that is not built', async () => {
    const off = await preview({ modules: { wholesale_core: { state: 'OFF' } } });
    expect(off.body.fields[0].code).toBe('core_module');
    planned.add('b2b_order_portal');
    const on = await preview({ modules: { b2b_order_portal: { state: 'ON' } } });
    planned.clear();
    expect(on.body.code).toBe('entitlements.module_not_available');
  });

  it('changes a preset for every customer on it, and leaves overrides alone', async () => {
    const other = (await admin('POST', '/tenants', customer('plain-pro'))).body.tenant.id;
    const change = { modules: { batch_fefo: false } };
    expect((await admin('POST', '/presets/GROSSISTE_PRO/preview', change)).status).toBe(403);
    const p = await owner('POST', '/presets/GROSSISTE_PRO/preview', change);
    const affected = p.body.affected.map((a: { tenantId: string }) => a.tenantId);
    expect(affected).toContain(other);
    // This customer already had it switched off by hand.
    expect(affected).not.toContain(id);
    const done = await owner('PUT', '/presets/GROSSISTE_PRO', {
      ...change,
      previewToken: p.body.previewToken,
      reason: 'Nouvelle offre Pro',
    });
    expect(done.status).toBe(200);
    const view = await admin('GET', `/tenants/${other}/entitlements`);
    expect(view.body.modules.batch_fefo.enabled).toBe(false);
    const listed = await admin('GET', '/presets');
    const child = listed.body.items.find(
      (x: { code: string }) => x.code === 'DISTRIBUTEUR_CASHVAN',
    );
    expect(child.resolved.modules.batch_fefo).toEqual({
      enabled: false,
      fromPreset: 'GROSSISTE_PRO',
    });
  });
});
