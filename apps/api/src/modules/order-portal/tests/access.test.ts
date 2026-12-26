import { api, portal } from '@zaki/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ok, type Company } from '../../../testing/sales-world.js';
import { createPortalWorld, PASSWORD, type PortalWorld } from './harness.js';

const { portalSession, portalCatalog, portalOrders, portalAccount } = portal;
let w: PortalWorld;
let c: Company;
beforeAll(async () => {
  w = await createPortalWorld();
  c = await w.company();
});
afterAll(() => w?.close());

const invite = async (more: Record<string, unknown> = {}) => {
  const client = await c.client();
  return ok(
    await c.call(api.portalPeople.create, {
      body: {
        clientId: client.id,
        fullName: 'Nadia Hamidi',
        phone: null,
        email: `n${Math.random()}@epicerie.dz`,
        seesAccount: true,
        ...more,
      },
    }),
  );
};
const accept = (link: string, password = PASSWORD) =>
  w.visit(portalSession.acceptInvitation, {
    body: { token: w.tokenOf(link), password, locale: 'ar' },
  });

describe('an invitation', () => {
  it('opens the portal once, for the person it names', async () => {
    const { person, link } = await invite();
    expect(link).toMatch(/^https:\/\/zaki\.test\/portail\/invitation#/);
    expect(person.state).toBe('INVITED');
    const body = { token: w.tokenOf(link) };
    const read = ok(await w.visit(portalSession.readInvitation, { body }));
    expect(read).toMatchObject({ fullName: 'Nadia Hamidi', isReset: false });
    expect(read.supplier).toMatchObject({ tenant: c.slug, company: 'MAIN' });

    const accepted = await accept(link);
    expect(ok(accepted)).toMatchObject({ locale: 'ar', ordering: { state: 'OPEN' } });
    expect(accepted.cookie).toMatch(/^zc1_/);
    expect((await accept(link)).problem.code).toBe('portal.invitation_invalid');
    const { items } = ok(
      await c.call(api.portalPeople.list, { query: { clientId: person.clientId } }),
    );
    expect(items[0]).toMatchObject({ state: 'ACTIVE' });
  });

  it('lets only one of two people who open it at once choose the password', async () => {
    const { link } = await invite();
    const answers = await Promise.all([accept(link), accept(link, 'une autre phrase')]);
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
  });

  it('runs out, and a new one replaces it', async () => {
    const { person, link } = await invite();
    const before = w.clock.now;
    w.clock.now = new Date(before.getTime() + 8 * 24 * 3_600_000);
    try {
      expect((await accept(link)).problem.code).toBe('portal.invitation_invalid');
      const params = { id: person.id };
      const second = ok(await c.call(api.portalPeople.invite, { params }));
      const third = ok(await c.call(api.portalPeople.invite, { params }));
      expect((await accept(second.link)).problem.code).toBe('portal.invitation_invalid');
      ok(await accept(third.link));
    } finally {
      w.clock.now = before;
    }
  });

  it('refuses a weak password without being used up', async () => {
    const { link } = await invite();
    const refused = await accept(link, 'motdepasse1');
    expect(refused.problem.fields).toEqual([{ path: 'password', code: 'password.too_common' }]);
    ok(await accept(link));
  });

  it('answers the same for a tenant that does not exist', async () => {
    const token = `${Buffer.alloc(16, 7).toString('base64url')}.${'a'.repeat(43)}`;
    const answer = await w.visit(portalSession.readInvitation, { body: { token } });
    expect(answer.problem.code).toBe('portal.invitation_invalid');
  });

  it('never reaches the database in the clear', async () => {
    const { link } = await invite();
    const rows = await c.read((tx) => tx.portalInvitation.findMany());
    expect(JSON.stringify(rows)).not.toContain(w.tokenOf(link));
  });
});

describe('signing in', () => {
  it('works with the phone as people write it, and the same answer meets every mistake', async () => {
    const client = await c.client();
    const { phone } = await w.buyer(c, client.id);
    const login = (body: Record<string, unknown>) =>
      w.visit(portalSession.login, {
        body: { tenant: c.slug, login: phone, password: PASSWORD, ...body },
      });
    const typed = `0${phone.slice(4, 7)} ${phone.slice(7)}`;
    expect(ok(await login({ login: typed })).client.name).toBe(client.legalName);
    for (const wrong of [
      { password: 'pas celui-là' },
      { login: '0550000000' },
      { login: 'nobody' },
      { tenant: 'inconnu' },
      { company: 'AUTRE' },
    ]) {
      const refused = await login(wrong);
      expect(refused.status).toBe(401);
      expect(refused.problem.code).toBe('auth.invalid_credentials');
      expect(refused.cookie).toBeUndefined();
    }
  });

  it('slows someone who guesses, and only for that account', async () => {
    const { phone } = await w.buyer(c, (await c.client()).id);
    const other = await w.buyer(c, (await c.client()).id);
    const guess = (login: string, password: string) =>
      w.visit(portalSession.login, {
        ip: '41.100.0.9',
        body: { tenant: c.slug, login, password },
      });
    for (let n = 0; n < 8; n += 1) await guess(phone, 'mauvais mot de passe');
    expect((await guess(phone, PASSWORD)).problem.code).toBe('request.rate_limited');
    ok(await guess(other.phone, PASSWORD));
  });

  it('ends at once when the person is disabled, and a password change ends the others', async () => {
    const buyer = await w.buyer(c, (await c.client()).id);
    const second = await w.visit(portalSession.login, {
      body: { tenant: c.slug, login: buyer.phone, password: PASSWORD },
    });
    ok(
      await buyer.call(portalSession.changePassword, {
        body: { current: PASSWORD, next: 'cinq camions verts' },
      }),
    );
    const visit = (cookie: string | undefined) =>
      w.visit(portalSession.me, cookie === undefined ? {} : { cookie });
    expect((await visit(second.cookie)).status).toBe(401);
    ok(await visit(buyer.cookie));

    const [person] = ok(
      await c.call(api.portalPeople.list, { query: { clientId: buyer.person.clientId } }),
    ).items;
    ok(
      await c.call(api.portalPeople.update, {
        params: { id: buyer.person.id },
        body: { version: person?.version, isActive: false },
      }),
    );
    expect((await visit(buyer.cookie)).status).toBe(401);
    const login = { tenant: c.slug, login: buyer.phone, password: 'cinq camions verts' };
    expect((await w.visit(portalSession.login, { body: login })).status).toBe(401);
  });

  it('leaves with a cookie that no longer opens anything', async () => {
    const buyer = await w.buyer(c, (await c.client()).id);
    ok(await buyer.call(portalSession.logout));
    expect((await buyer.call(portalSession.me)).status).toBe(401);
  });

  it('never mistakes one kind of session for the other', async () => {
    const buyer = await w.buyer(c, (await c.client()).id);
    expect((await buyer.call(api.clients.list)).status).toBe(401);
    expect((await w.visit(portalSession.me, { cookie: 'zs1_x' })).status).toBe(401);
  });
});

describe('the wholesaler', () => {
  it('gives one phone to one person in a company', async () => {
    const { phone } = await w.buyer(c, (await c.client()).id);
    const client = await c.client();
    const body = { clientId: client.id, fullName: 'Autre', phone, email: null, seesAccount: true };
    expect((await c.call(api.portalPeople.create, { body })).problem.code).toBe(
      'portal.login_taken',
    );
  });

  it('needs the right to invite, and a client of the company', async () => {
    const seller = await c.person(['sales.document.read']);
    expect((await seller.call(api.portalPeople.list)).status).toBe(403);
    expect((await seller.call(api.receivedOrders.count)).status).toBe(200);
    const other = await w.company();
    const stranger = await other.client();
    const body = {
      clientId: stranger.id,
      fullName: 'Autre',
      phone: '+213550999888',
      email: null,
      seesAccount: true,
    };
    const refused = await c.call(api.portalPeople.create, { body });
    expect(refused.problem.fields).toEqual([{ path: 'clientId', code: 'unknown' }]);
  });

  it('keeps what two people saved from overwriting each other', async () => {
    const own = await w.company();
    const rules = {
      acceptsOrders: true,
      showsAvailability: false,
      minimumOrderHt: null,
      welcomeFr: 'Bienvenue',
      welcomeAr: null,
      hiddenFamilyIds: [],
    };
    const save = (version: number) =>
      own.call(api.portalAdmin.saveSettings, { body: { ...rules, version } });
    const first = ok(await save(0));
    expect(first).toMatchObject({
      version: 1,
      address: `https://zaki.test/portail/${own.slug}`,
    });
    expect((await save(0)).problem.code).toBe('resource.version_conflict');
    expect(ok(await save(1)).version).toBe(2);
    const query = { tenant: own.slug };
    expect(ok(await w.visit(portalSession.front, { query })).welcome.fr).toBe('Bienvenue');
  });
});

describe('a closed portal', () => {
  it('does not exist for anyone, signed in or not', async () => {
    const own = await w.company();
    const buyer = await w.buyer(own, (await own.client()).id);
    own.grant({ modules: { b2b_order_portal: false } });
    const front = await w.visit(portalSession.front, { query: { tenant: own.slug } });
    expect(front.status).toBe(404);
    for (const e of [portalSession.me, portalCatalog.products, portalOrders.list]) {
      expect((await buyer.call(e)).status).toBe(404);
    }
    const login = { tenant: own.slug, login: buyer.phone, password: PASSWORD };
    const refused = await w.visit(portalSession.login, { body: login });
    expect(refused.problem.code).toBe('auth.invalid_credentials');
    expect((await own.call(api.portalPeople.list)).status).toBe(404);
  });

  it('hides the account from someone who may only order', async () => {
    const client = await c.client();
    const buyer = await w.buyer(c, client.id, { seesAccount: false });
    for (const e of [portalAccount.summary, portalAccount.invoices]) {
      expect((await buyer.call(e)).status).toBe(404);
    }
    ok(await buyer.call(portalOrders.list));
  });
});
