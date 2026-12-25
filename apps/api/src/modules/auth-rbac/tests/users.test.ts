import { api } from '@zaki/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, PASSWORD, TEMPORARY, type World } from './harness.js';

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());

type Tenant = Awaited<ReturnType<World['createTenant']>>;
const everywhere = (roleId: string) => [{ roleId, dossierId: null }];

const create = (cookie: string, body: object, key?: string) =>
  world.call(
    api.users.create,
    { body: { fullName: 'Un Employé', temporaryPassword: TEMPORARY, ...body } },
    { cookie, ...(key ? { key } : {}) },
  );
const update = (cookie: string, id: string, body: object) =>
  world.call(api.users.update, { params: { id }, body }, { cookie });
const setStatus = (cookie: string, id: string, status: string, version: number) =>
  world.call(api.users.setStatus, { params: { id }, body: { status, version } }, { cookie });
const reset = (cookie: string, id: string) =>
  world.call(
    api.users.resetPassword,
    { params: { id }, body: { temporaryPassword: TEMPORARY } },
    { cookie },
  );
const read = async (tenant: Tenant, id: string) =>
  (await world.call(api.users.get, { params: { id } }, { cookie: tenant.owner })).body;

/** Someone who may manage users but holds few other rights. */
async function addHrClerk(tenant: Tenant) {
  const role = await world.addRole(tenant, 'HR_CLERK', ['auth.user.read', 'auth.user.manage']);
  return world.addUser(tenant, 'clerk', everywhere(role));
}

describe('creating users', () => {
  it('refuses duplicates, unknown roles and companies, and an owner of one company only', async () => {
    const tenant = await world.createTenant();
    const other = await world.createTenant();
    const roles = everywhere(tenant.roles.SALES);
    expect((await create(tenant.owner, { username: 'ali', roles })).status).toBe(201);
    expect((await create(tenant.owner, { username: 'ALI', roles })).code).toBe(
      'resource.already_exists',
    );
    // The same name in another customer's account is someone else.
    expect(
      (await create(other.owner, { username: 'ali', roles: everywhere(other.roles.SALES) })).status,
    ).toBe(201);

    const cases = [
      [everywhere(other.roles.SALES), 'roles.0.roleId', 'unknown'],
      [[{ roleId: tenant.roles.SALES, dossierId: other.a }], 'roles', 'unknown_dossier'],
      [
        [{ roleId: tenant.roles.OWNER, dossierId: tenant.a }],
        'roles.0.dossierId',
        'owner_is_everywhere',
      ],
      [[...roles, ...roles], 'roles.1', 'duplicate'],
    ] as const;
    for (const [index, [wrong, path, code]] of cases.entries()) {
      const answer = await create(tenant.owner, { username: `bad${index}`, roles: wrong });
      expect(answer.problem.fields).toEqual([{ path, code }]);
    }
    const weak = await create(tenant.owner, {
      username: 'weak',
      roles,
      temporaryPassword: 'motdepasse2027',
    });
    expect(weak.problem.fields).toEqual([
      { path: 'temporaryPassword', code: 'password.too_common' },
    ]);
  });

  it('answers a repeated request once', async () => {
    const tenant = await world.createTenant();
    const body = { username: 'once', roles: everywhere(tenant.roles.SALES) };
    const key = randomUUID();
    const [first, second] = [
      await create(tenant.owner, body, key),
      await create(tenant.owner, body, key),
    ];
    expect(second.status).toBe(201);
    expect(second.body.id).toBe(first.body.id);
  });

  it('takes a place of the quota, only when the user is really created', async () => {
    const tenant = await world.createTenant();
    world.seats.set(tenant.tenantId, 1);
    const roles = everywhere(tenant.roles.SALES);
    const ali = await create(tenant.owner, { username: 'ali', roles });
    expect(ali.status).toBe(201);
    expect((await create(tenant.owner, { username: 'omar', roles })).code).toBe('quota.exceeded');
    // A disabled user frees the place, and needs one again to come back.
    const off = await setStatus(tenant.owner, ali.body.id, 'DISABLED', ali.body.version);
    expect(off.status).toBe(200);
    expect((await create(tenant.owner, { username: 'omar', roles })).status).toBe(201);
    const back = await setStatus(tenant.owner, ali.body.id, 'ACTIVE', off.body.version);
    expect(back.code).toBe('quota.exceeded');
    expect((await read(tenant, ali.body.id)).status).toBe('DISABLED');
  });
});

describe('limits of a user manager', () => {
  it('cannot give a right they lack, nor touch someone who has it', async () => {
    const tenant = await world.createTenant();
    const clerk = await addHrClerk(tenant);
    const strong = await world.addRole(tenant, 'STRONG', ['company.dossier.manage']);
    const weak = await world.addRole(tenant, 'WEAK', ['auth.user.read']);
    const boss = await world.addUser(tenant, 'boss', everywhere(strong));

    const attempts = [
      await create(clerk.cookie, { username: 'x1', roles: everywhere(strong) }),
      await create(clerk.cookie, { username: 'x2', roles: everywhere(tenant.roles.OWNER) }),
      await update(clerk.cookie, boss.id, { fullName: 'Piraté', version: boss.version + 1 }),
      await reset(clerk.cookie, boss.id),
      await reset(clerk.cookie, tenant.ownerId),
      await setStatus(clerk.cookie, tenant.ownerId, 'DISABLED', 2),
    ];
    for (const attempt of attempts) expect(attempt.code).toBe('auth.rights_exceeded');

    const made = await create(clerk.cookie, { username: 'junior', roles: everywhere(weak) });
    expect(made.status).toBe(201);
    const raised = await update(clerk.cookie, made.body.id, {
      roles: everywhere(strong),
      version: made.body.version,
    });
    expect(raised.code).toBe('auth.rights_exceeded');
    expect((await reset(clerk.cookie, made.body.id)).status).toBe(204);
  });

  it('cannot change their own rights, status or password this way, even as owner', async () => {
    const tenant = await world.createTenant();
    const owner = await read(tenant, tenant.ownerId);
    const id = tenant.ownerId;
    const { version } = owner;
    expect(
      (await update(tenant.owner, id, { roles: everywhere(tenant.roles.SALES), version })).code,
    ).toBe('auth.forbidden');
    expect((await setStatus(tenant.owner, id, 'DISABLED', version)).code).toBe('auth.forbidden');
    expect((await reset(tenant.owner, id)).code).toBe('auth.forbidden');
    expect((await update(tenant.owner, id, { phone: '0550', version })).body.phone).toBe('0550');
  });

  it('needs the right for the whole account, not for one company', async () => {
    const tenant = await world.createTenant();
    const role = await world.addRole(tenant, 'LOCAL_HR', ['auth.user.read', 'auth.user.manage']);
    const local = await world.addUser(tenant, 'local', [{ roleId: role, dossierId: tenant.a }]);
    expect((await world.call(api.users.list, {}, { cookie: local.cookie })).code).toBe(
      'auth.forbidden',
    );
    const attempt = await create(local.cookie, {
      username: 'friend',
      roles: [{ roleId: role, dossierId: tenant.a }],
    });
    expect(attempt.code).toBe('auth.forbidden');
  });

  it('never reaches another customer', async () => {
    const [one, two] = [await world.createTenant(), await world.createTenant()];
    const get = await world.call(
      api.users.get,
      { params: { id: two.ownerId } },
      { cookie: one.owner },
    );
    expect(get.code).toBe('resource.not_found');
    expect((await reset(one.owner, two.ownerId)).code).toBe('resource.not_found');
    expect((await setStatus(one.owner, two.ownerId, 'DISABLED', 2)).code).toBe(
      'resource.not_found',
    );
    expect((await world.login(two.slug, 'patron', PASSWORD)).status).toBe(200);
  });
});

describe('changes take effect at once', () => {
  it('on every open session, when rights change or the user is disabled', async () => {
    const tenant = await world.createTenant();
    const user = await world.addUser(tenant, 'karim', everywhere(tenant.roles.MANAGER));
    const list = () => world.call(api.users.list, {}, { cookie: user.cookie });
    expect((await list()).status).toBe(200);

    const { version } = await read(tenant, user.id);
    const moved = await update(tenant.owner, user.id, {
      roles: everywhere(tenant.roles.SALES),
      version,
    });
    expect((await list()).code).toBe('auth.forbidden');

    await setStatus(tenant.owner, user.id, 'DISABLED', moved.body.version);
    expect((await list()).code).toBe('auth.unauthenticated');
    const off = await read(tenant, user.id);
    await setStatus(tenant.owner, user.id, 'ACTIVE', off.version);
    // Coming back needs a new login: the old session stays closed.
    expect((await list()).code).toBe('auth.unauthenticated');
    expect((await world.login(tenant.slug, 'karim', PASSWORD)).status).toBe(200);
  });

  it('a password reset closes sessions and removes the PIN', async () => {
    const tenant = await world.createTenant();
    const user = await world.addUser(tenant, 'karim', everywhere(tenant.roles.MANAGER));
    await world.call(
      api.session.setPin,
      { body: { password: PASSWORD, pin: '482915' } },
      { cookie: user.cookie },
    );
    expect((await read(tenant, user.id)).hasPin).toBe(true);
    expect((await reset(tenant.owner, user.id)).status).toBe(204);
    expect((await read(tenant, user.id)).hasPin).toBe(false);
    expect((await world.call(api.session.me, {}, { cookie: user.cookie })).status).toBe(401);
    expect((await world.login(tenant.slug, 'karim', PASSWORD)).status).toBe(401);
    const again = await world.login(tenant.slug, 'karim', TEMPORARY);
    expect(again.body.user.mustChangePassword).toBe(true);
  });

  it('refuses to overwrite a change the editor has not seen', async () => {
    const tenant = await world.createTenant();
    const user = await world.addUser(tenant, 'karim', everywhere(tenant.roles.SALES));
    const { version } = await read(tenant, user.id);
    expect((await update(tenant.owner, user.id, { phone: '1', version })).status).toBe(200);
    expect((await update(tenant.owner, user.id, { phone: '2', version })).code).toBe(
      'resource.version_conflict',
    );
  });
});

describe('owners', () => {
  it('leaves one owner when two disable each other at the same moment', async () => {
    for (let round = 0; round < 5; round += 1) {
      const tenant = await world.createTenant();
      const second = await world.addUser(tenant, 'associe', everywhere(tenant.roles.OWNER));
      const [one, two] = [await read(tenant, tenant.ownerId), await read(tenant, second.id)];
      const answers = await Promise.all([
        setStatus(tenant.owner, two.id, 'DISABLED', two.version),
        setStatus(second.cookie, one.id, 'DISABLED', one.version),
      ]);
      expect(answers.filter((a) => a.status === 200)).toHaveLength(1);
      const left = await world.db.withTenant(tenant, (tx) =>
        tx.user.count({ where: { isTenantOwner: true, status: 'ACTIVE' } }),
      );
      expect(left).toBe(1);
    }
  });

  it('keeps the owner flag in step with the role', async () => {
    const tenant = await world.createTenant();
    const second = await world.addUser(tenant, 'associe', everywhere(tenant.roles.OWNER));
    const before = await read(tenant, second.id);
    expect(before.isTenantOwner).toBe(true);
    const after = await update(tenant.owner, second.id, {
      roles: everywhere(tenant.roles.SALES),
      version: before.version,
    });
    expect(after.body.isTenantOwner).toBe(false);
  });
});

describe('list and journal', () => {
  it('pages through everyone once, and searches both alphabets', async () => {
    const tenant = await world.createTenant();
    for (const [username, fullNameAr] of [
      ['ali', 'علي'],
      ['badis', 'باديس'],
      ['celia', 'سيليا'],
    ]) {
      await create(tenant.owner, { username, fullNameAr, roles: everywhere(tenant.roles.SALES) });
    }
    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const { body }: { body: { items: { username: string }[]; nextCursor: string | null } } =
        await world.call(
          api.users.list,
          { query: { limit: '3', ...(cursor ? { cursor } : {}) } },
          { cookie: tenant.owner },
        );
      seen.push(...body.items.map((u) => u.username));
      cursor = body.nextCursor;
    } while (cursor);
    expect(seen).toEqual(['ali', 'badis', 'celia', 'patron']);
    const found = await world.call(
      api.users.list,
      { query: { q: 'باديس' } },
      { cookie: tenant.owner },
    );
    expect(found.body.items.map((u) => u.username)).toEqual(['badis']);
    const broken = await world.call(
      api.users.list,
      { query: { cursor: '%%%' } },
      { cookie: tenant.owner },
    );
    expect(broken.code).toBe('request.invalid');
  });

  it('records who did what, and no secret', async () => {
    const tenant = await world.createTenant();
    const user = await world.addUser(tenant, 'karim', everywhere(tenant.roles.SALES));
    await world.call(
      api.session.setPin,
      { body: { password: PASSWORD, pin: '482915' } },
      { cookie: user.cookie },
    );
    await reset(tenant.owner, user.id);
    const log = await world.db.withTenant(tenant, (tx) =>
      tx.auditLog.findMany({ where: { entityId: user.id }, orderBy: { id: 'asc' } }),
    );
    expect(log.map((l) => l.action)).toEqual([
      'auth.user.created',
      'auth.session.opened',
      'auth.password.changed',
      'auth.pin.changed',
      'auth.password.reset',
    ]);
    expect(log[0]?.userId).toBe(tenant.ownerId);
    const text = JSON.stringify(log);
    for (const secret of [PASSWORD, TEMPORARY, '482915', '$argon2']) {
      expect(text).not.toContain(secret);
    }
  });
});
