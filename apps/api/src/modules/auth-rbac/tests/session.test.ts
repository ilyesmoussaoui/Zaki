import { api, MODULE_KEYS } from '@zaki/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { issueImpersonationToken, issueTenantToken } from '../domain/session.js';
import { createWorld, DAY, HOUR, MINUTE, PASSWORD, TEMPORARY, type World } from './harness.js';

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());

const me = (cookie: string | undefined, options = {}) =>
  world.call(api.session.me, {}, { cookie, ...options });

describe('first login', () => {
  it('allows nothing but choosing a password', async () => {
    const tenant = await world.createTenant();
    const user = await world.call(
      api.users.create,
      {
        body: {
          username: 'nadia',
          fullName: 'Nadia B',
          temporaryPassword: TEMPORARY,
          roles: [{ roleId: tenant.roles.MANAGER, dossierId: null }],
        },
      },
      { cookie: tenant.owner },
    );
    expect(user.body.status).toBe('INVITED');

    const first = await world.login(tenant.slug, 'nadia', TEMPORARY);
    expect(first.status).toBe(200);
    expect(first.body.user.mustChangePassword).toBe(true);
    const blocked = await world.call(api.users.list, {}, { cookie: first.cookie });
    expect(blocked.code).toBe('auth.password_change_required');

    const change = (next: string) =>
      world.call(
        api.session.changePassword,
        { body: { current: TEMPORARY, next } },
        { cookie: first.cookie },
      );
    expect((await change('nadia-2027!!')).problem.fields).toEqual([
      { path: 'next', code: 'password.contains_identity' },
    ]);
    expect((await change(TEMPORARY)).problem.fields).toEqual([
      { path: 'next', code: 'password.unchanged' },
    ]);
    expect((await change(PASSWORD)).status).toBe(204);
    expect((await world.call(api.users.list, {}, { cookie: first.cookie })).status).toBe(200);
    expect((await world.login(tenant.slug, 'nadia', TEMPORARY)).code).toBe(
      'auth.invalid_credentials',
    );
  });

  it('refuses a temporary password after seven days', async () => {
    const tenant = await world.createTenant();
    const body = {
      username: 'late',
      fullName: 'Late Comer',
      temporaryPassword: TEMPORARY,
      roles: [{ roleId: tenant.roles.SALES, dossierId: null }],
    };
    await world.call(api.users.create, { body }, { cookie: tenant.owner });
    world.advance(7 * DAY);
    expect((await world.login(tenant.slug, 'late', TEMPORARY)).code).toBe(
      'auth.temporary_password_expired',
    );
    expect((await world.login(tenant.slug, 'late', 'wrong password')).code).toBe(
      'auth.invalid_credentials',
    );
  });
});

describe('login', () => {
  it('sets a cookie scripts cannot read, and stores only its hash', async () => {
    const tenant = await world.createTenant();
    const { setCookie, cookie } = await world.login(tenant.slug, 'PATRON ', PASSWORD);
    expect(setCookie).toMatch(/^__Host-zaki_session=zs1_/);
    for (const part of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/']) {
      expect(setCookie).toContain(part);
    }
    expect(setCookie).not.toContain('Domain');
    const stored = await world.db.withTenant(tenant, (tx) => tx.userSession.findMany());
    const token = cookie?.split('=')[1] ?? 'missing';
    expect(stored.length).toBeGreaterThan(0);
    expect(JSON.stringify(stored)).not.toContain(token);
  });

  it('gives one answer whatever is wrong', async () => {
    const tenant = await world.createTenant();
    const prospect = await world.createTenant('PROSPECT');
    const gone = await world.addUser(tenant, 'gone', [
      { roleId: tenant.roles.SALES, dossierId: null },
    ]);
    await world.call(
      api.users.setStatus,
      { params: { id: gone.id }, body: { status: 'DISABLED', version: gone.version + 1 } },
      { cookie: tenant.owner },
    );
    const answers = [
      await world.login('no-such-company', 'patron', PASSWORD),
      await world.login(tenant.slug, 'nobody', PASSWORD),
      await world.login(tenant.slug, 'patron', 'wrong password'),
      await world.login(tenant.slug, 'gone', PASSWORD),
      await world.login(prospect.slug, 'patron', prospect.temporary),
    ];
    for (const answer of answers) {
      expect([answer.status, answer.code]).toEqual([401, 'auth.invalid_credentials']);
      expect(answer.setCookie).toBeUndefined();
    }
  });

  it('slows guessing, also for names that do not exist, then lets the user back in', async () => {
    const tenant = await world.createTenant();
    for (const username of ['patron', 'nobody']) {
      const codes = [];
      for (let i = 0; i < 9; i += 1) {
        codes.push((await world.login(tenant.slug, username, 'wrong password')).code);
      }
      expect(codes.filter((c) => c === 'auth.invalid_credentials')).toHaveLength(8);
      expect(codes.at(-1)).toBe('request.rate_limited');
    }
    const blocked = await world.login(tenant.slug, 'patron', PASSWORD);
    expect(blocked.status).toBe(429);
    const wait = Number(blocked.problem.params?.retryAfterSeconds);
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(600);
    world.advance(wait * 1000);
    expect((await world.login(tenant.slug, 'patron', PASSWORD)).status).toBe(200);
  });

  it('counts parallel guesses before checking them', async () => {
    const tenant = await world.createTenant();
    const answers = await Promise.all(
      Array.from({ length: 20 }, () => world.login(tenant.slug, 'patron', 'wrong password')),
    );
    expect(answers.filter((a) => a.code === 'auth.invalid_credentials')).toHaveLength(8);
  });

  it('blocks an address that tries many accounts, and no other address', async () => {
    const tenant = await world.createTenant();
    const attacker = { ip: '105.1.1.1' };
    for (let i = 0; i < 60; i += 1) {
      await world.login(tenant.slug, `guess${i}`, 'wrong password', attacker);
    }
    expect((await world.login(tenant.slug, 'patron', PASSWORD, attacker)).code).toBe(
      'request.rate_limited',
    );
    expect((await world.login(tenant.slug, 'patron', PASSWORD)).status).toBe(200);
  });

  it('refuses a request sent by another site', async () => {
    const tenant = await world.createTenant();
    const answer = await world.login(tenant.slug, 'patron', PASSWORD, {
      origin: 'https://evil.test',
    });
    expect(answer.code).toBe('auth.forbidden');
  });
});

describe('sessions', () => {
  it('last while used, end after twelve idle hours, and never pass a week', async () => {
    const tenant = await world.createTenant();
    const { cookie } = await world.login(tenant.slug, 'patron', PASSWORD);
    const idle = await world.login(tenant.slug, 'patron', PASSWORD);
    for (let hours = 10; hours < 7 * 24; hours += 10) {
      world.advance(10 * HOUR);
      expect((await me(cookie)).status).toBe(200);
    }
    expect((await me(idle.cookie)).code).toBe('auth.unauthenticated');
    world.advance(8 * HOUR + MINUTE);
    expect((await me(cookie)).code).toBe('auth.unauthenticated');
  });

  it('end at logout, and only the one that logged out', async () => {
    const tenant = await world.createTenant();
    const [one, two] = [
      await world.login(tenant.slug, 'patron', PASSWORD),
      await world.login(tenant.slug, 'patron', PASSWORD),
    ];
    const out = await world.call(api.session.logout, {}, { cookie: one.cookie });
    expect(out.status).toBe(204);
    expect(out.setCookie).toContain('Max-Age=0');
    expect((await me(one.cookie)).status).toBe(401);
    expect((await me(two.cookie)).status).toBe(200);
  });

  it('end elsewhere when the password changes', async () => {
    const tenant = await world.createTenant();
    const other = await world.login(tenant.slug, 'patron', PASSWORD);
    const next = 'cinq palettes de lait';
    await world.call(
      api.session.changePassword,
      { body: { current: PASSWORD, next } },
      { cookie: tenant.owner },
    );
    expect((await me(tenant.owner)).status).toBe(200);
    expect((await me(other.cookie)).status).toBe(401);
  });

  it('are forgotten thirty days after they end', async () => {
    const tenant = await world.createTenant();
    const count = () => world.db.withTenant(tenant, (tx) => tx.userSession.count());
    await world.login(tenant.slug, 'patron', PASSWORD);
    expect(await count()).toBe(2);
    world.advance(31 * DAY);
    await world.login(tenant.slug, 'patron', PASSWORD);
    expect(await count()).toBe(1);
  });

  it('cannot be moved to another tenant', async () => {
    const [one, two] = [await world.createTenant(), await world.createTenant()];
    const secret = one.owner.split('.')[1] ?? '';
    const prefix = issueTenantToken(two.tenantId).token.split('.')[0] ?? '';
    expect((await me(`__Host-zaki_session=${prefix}.${secret}`)).status).toBe(401);
    expect((await me(undefined)).status).toBe(401);
    expect((await me('__Host-zaki_session=garbage')).status).toBe(401);
  });
});

describe('who am I', () => {
  it('lists the companies the user may open, with the rights held in each', async () => {
    const tenant = await world.createTenant();
    const user = await world.addUser(tenant, 'samir', [
      { roleId: tenant.roles.MANAGER, dossierId: tenant.b },
    ]);
    const { body } = await me(user.cookie);
    expect(body.dossiers.map((d) => d.id)).toEqual([tenant.b]);
    expect(body.dossiers[0]?.permissions).toContain('auth.user.read');
    expect(body.dossiers[0]?.permissions).not.toContain('auth.user.manage');
    expect((await me(tenant.owner)).body.dossiers).toHaveLength(2);
    // Another company of the same customer looks like one that does not exist.
    expect((await me(user.cookie, { dossier: tenant.a })).code).toBe('resource.not_found');
    expect((await me(user.cookie, { dossier: randomUUID() })).code).toBe('resource.not_found');
  });

  it('leaves out the rights of a module that is off', async () => {
    const tenant = await world.createTenant();
    world.modulesOff.set(tenant.tenantId, new Set(MODULE_KEYS));
    expect((await me(tenant.owner)).body.dossiers[0]?.permissions).toEqual([]);
  });

  it('keeps the language and merges screen preferences', async () => {
    const tenant = await world.createTenant();
    const patch = (body: object) =>
      world.call(api.session.updatePreferences, { body }, { cookie: tenant.owner });
    await patch({ locale: 'ar', preferences: { columns: ['sku'], density: 'compact' } });
    const { body } = await patch({ preferences: { density: null, theme: 'dark' } });
    expect(body.user.locale).toBe('ar');
    expect(body.user.preferences).toEqual({ columns: ['sku'], theme: 'dark' });
    expect((await patch({ preferences: { big: 'x'.repeat(40_000) } })).code).toBe(
      'request.invalid',
    );
  });
});

describe('support session', () => {
  it('sees the account, changes nothing, and ends at logout', async () => {
    const tenant = await world.createTenant();
    const { token, hash } = issueImpersonationToken();
    const sessionId = randomUUID();
    world.support.set(hash, {
      sessionId,
      tenantId: tenant.tenantId,
      platformUserId: randomUUID(),
      agent: 'Support Zaki',
      reason: 'Ticket 42',
      expiresAt: new Date(world.now().getTime() + 30 * MINUTE),
    });
    const cookie = `__Host-zaki_session=${token}`;
    const seen = await me(cookie);
    expect(seen.body.impersonation?.agent).toBe('Support Zaki');
    expect(seen.body.dossiers).toHaveLength(2);
    expect((await world.call(api.users.list, {}, { cookie })).body.items).toHaveLength(1);
    expect((await world.call(api.roles.list, {}, { cookie })).body.items).toHaveLength(7);

    const write = await world.call(
      api.users.setStatus,
      { params: { id: tenant.ownerId }, body: { status: 'DISABLED', version: 1 } },
      { cookie },
    );
    expect(write.code).toBe('tenant.read_only');

    expect((await world.call(api.session.logout, {}, { cookie })).status).toBe(204);
    expect((await me(cookie)).status).toBe(401);
  });

  it('expires after its thirty minutes even if the port still knows it', async () => {
    const tenant = await world.createTenant();
    const { token, hash } = issueImpersonationToken();
    world.support.set(hash, {
      sessionId: randomUUID(),
      tenantId: tenant.tenantId,
      platformUserId: randomUUID(),
      agent: 'Support',
      reason: 'Ticket 43',
      expiresAt: new Date(world.now().getTime() + 30 * MINUTE),
    });
    world.advance(30 * MINUTE);
    expect((await me(`__Host-zaki_session=${token}`)).status).toBe(401);
  });
});
