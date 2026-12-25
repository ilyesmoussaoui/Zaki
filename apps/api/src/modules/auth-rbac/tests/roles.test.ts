import { api, MODULE_KEYS, PERMISSIONS } from '@zaki/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, type World } from './harness.js';

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());

const list = async (cookie: string) =>
  (await world.call(api.roles.list, {}, { cookie })).body.items;
const update = (cookie: string, id: string, body: object) =>
  world.call(api.roles.update, { params: { id }, body }, { cookie });
const remove = (cookie: string, id: string) =>
  world.call(api.roles.remove, { params: { id } }, { cookie });
const everywhere = (roleId: string) => [{ roleId, dossierId: null }];

describe('system roles', () => {
  it('exist for every customer, with the permissions of the release', async () => {
    const tenant = await world.createTenant();
    const roles = await list(tenant.owner);
    expect(roles.map((r) => r.code).sort()).toEqual([
      'ACCOUNTANT',
      'CASHIER',
      'DRIVER',
      'MANAGER',
      'OWNER',
      'SALES',
      'STOREKEEPER',
    ]);
    const owner = roles.find((r) => r.code === 'OWNER');
    expect(owner?.permissions).toEqual(Object.keys(PERMISSIONS));
    expect(owner?.userCount).toBe(1);
  });

  it('can be neither changed, deleted nor imitated', async () => {
    const tenant = await world.createTenant();
    const id = tenant.roles.SALES;
    expect((await update(tenant.owner, id, { nameFr: 'Autre', version: 1 })).code).toBe(
      'resource.invalid_state',
    );
    expect((await remove(tenant.owner, id)).code).toBe('resource.invalid_state');
    const fake = await world.call(
      api.roles.create,
      { body: { code: 'OWNER', nameFr: 'Faux', nameAr: 'مزيف', permissions: [] } },
      { cookie: tenant.owner },
    );
    expect(fake.code).toBe('resource.already_exists');
  });
});

describe('custom roles', () => {
  it('change the rights of their holders at once', async () => {
    const tenant = await world.createTenant();
    const roleId = await world.addRole(tenant, 'CHEF', ['company.dossier.read']);
    const user = await world.addUser(tenant, 'chef', everywhere(roleId));
    const users = () => world.call(api.users.list, {}, { cookie: user.cookie });
    expect((await users()).code).toBe('auth.forbidden');
    const changed = await update(tenant.owner, roleId, {
      permissions: ['auth.user.read'],
      version: 1,
    });
    expect(changed.body).toMatchObject({
      permissions: ['auth.user.read'],
      userCount: 1,
      version: 2,
    });
    expect((await users()).status).toBe(200);
    expect((await update(tenant.owner, roleId, { nameFr: 'Vieux', version: 1 })).code).toBe(
      'resource.version_conflict',
    );
  });

  it('are deleted only when nobody holds them', async () => {
    const tenant = await world.createTenant();
    const roleId = await world.addRole(tenant, 'TEMP', ['company.dossier.read']);
    const user = await world.addUser(tenant, 'temp', everywhere(roleId));
    expect((await remove(tenant.owner, roleId)).code).toBe('resource.in_use');
    const { body } = await world.call(
      api.users.get,
      { params: { id: user.id } },
      { cookie: tenant.owner },
    );
    await world.call(
      api.users.update,
      {
        params: { id: user.id },
        body: { roles: everywhere(tenant.roles.SALES), version: body.version },
      },
      { cookie: tenant.owner },
    );
    expect((await remove(tenant.owner, roleId)).status).toBe(204);
    expect((await remove(tenant.owner, roleId)).code).toBe('resource.not_found');
  });

  it('cannot carry a right their author lacks, nor be edited by someone weaker', async () => {
    const tenant = await world.createTenant();
    const editor = await world.addRole(tenant, 'EDITOR', ['auth.role.read', 'auth.role.manage']);
    const strong = await world.addRole(tenant, 'STRONG', ['auth.user.manage']);
    const user = await world.addUser(tenant, 'editor', everywhere(editor));
    const created = await world.call(
      api.roles.create,
      { body: { code: 'MINE', nameFr: 'Mien', nameAr: 'لي', permissions: ['auth.user.manage'] } },
      { cookie: user.cookie },
    );
    const attempts = [
      created,
      await update(user.cookie, editor, {
        permissions: ['auth.role.read', 'auth.role.manage', 'auth.user.manage'],
        version: 1,
      }),
      await update(user.cookie, strong, { permissions: [], version: 1 }),
      await remove(user.cookie, strong),
    ];
    for (const attempt of attempts) expect(attempt.code).toBe('auth.rights_exceeded');
  });

  it('never cross from one customer to another', async () => {
    const [one, two] = [await world.createTenant(), await world.createTenant()];
    const roleId = await world.addRole(two, 'SECRET', ['audit.log.read']);
    expect((await update(one.owner, roleId, { nameFr: 'Vol', version: 1 })).code).toBe(
      'resource.not_found',
    );
    expect((await remove(one.owner, roleId)).code).toBe('resource.not_found');
    expect((await list(one.owner)).some((r) => r.id === roleId)).toBe(false);
  });
});

describe('a module that is off', () => {
  it('hides its permissions, refuses them, and gives them back unchanged', async () => {
    const tenant = await world.createTenant();
    const roleId = await world.addRole(tenant, 'AUDITOR', ['audit.log.read']);
    const off = world.modulesOff;
    const permissions = async () =>
      (await world.call(api.roles.permissions, {}, { cookie: tenant.owner })).body.items;
    expect(await permissions()).toHaveLength(Object.keys(PERMISSIONS).length);

    off.set(tenant.tenantId, new Set(MODULE_KEYS));
    expect(await permissions()).toEqual([]);
    expect((await list(tenant.owner)).find((r) => r.id === roleId)?.permissions).toEqual([]);
    const asked = await update(tenant.owner, roleId, {
      permissions: ['audit.log.read'],
      version: 1,
    });
    expect(asked.problem.fields).toEqual([{ path: 'permissions.0', code: 'unknown' }]);
    expect((await update(tenant.owner, roleId, { permissions: [], version: 1 })).status).toBe(200);

    off.delete(tenant.tenantId);
    expect((await list(tenant.owner)).find((r) => r.id === roleId)?.permissions).toEqual([
      'audit.log.read',
    ]);
  });
});

describe('the permissions table', () => {
  it('matches the release', async () => {
    const rows = await world.db.withPlatform((tx) => tx.permission.findMany());
    const stored = new Map(rows.map((r) => [r.key, r]));
    for (const [key, definition] of Object.entries(PERMISSIONS)) {
      expect(stored.get(key)).toMatchObject({
        moduleKey: definition.module,
        nameFr: definition.fr,
        nameAr: definition.ar,
        isSensitive: 'sensitive' in definition,
      });
    }
    expect(rows).toHaveLength(Object.keys(PERMISSIONS).length);
  });
});
