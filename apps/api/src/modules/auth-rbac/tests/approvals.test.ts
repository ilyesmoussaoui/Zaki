import { api } from '@zaki/contracts';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createWorld, MINUTE, PASSWORD, sensitiveAction, type World } from './harness.js';

const PIN = '482915';
let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());

type Tenant = Awaited<ReturnType<World['createTenant']>>;

const setPin = (cookie: string, pin: string, password = PASSWORD) =>
  world.call(api.session.setPin, { body: { password, pin } }, { cookie });

/** A seller without the right, a supervisor with it in one company, and the owner. */
async function shop() {
  const tenant = await world.createTenant();
  const seller = await world.addUser(tenant, 'seller', [
    { roleId: tenant.roles.SALES, dossierId: null },
  ]);
  const roleId = await world.addRole(tenant, 'SUPERVISOR', ['company.dossier.manage']);
  const supervisor = await world.addUser(tenant, 'super', [{ roleId, dossierId: tenant.a }]);
  await setPin(supervisor.cookie, PIN);
  return { tenant, seller, supervisor };
}

const ask = (cookie: string, body: object, dossier?: string) =>
  world.call(
    api.session.approve,
    {
      body: {
        username: 'super',
        pin: PIN,
        permission: 'company.dossier.manage',
        subjectType: 'sales_document',
        ...body,
      },
    },
    { cookie, ...(dossier ? { dossier } : {}) },
  );
const act = (cookie: string, body: object, approval?: string, dossier?: string) =>
  world.call(
    sensitiveAction,
    { body },
    { cookie, ...(approval ? { approval } : {}), ...(dossier ? { dossier } : {}) },
  );

describe('PIN', () => {
  it('needs the password, six digits, and nothing obvious', async () => {
    const tenant: Tenant = await world.createTenant();
    expect((await setPin(tenant.owner, PIN, 'wrong password')).problem.fields).toEqual([
      { path: 'password', code: 'password.incorrect' },
    ]);
    expect((await setPin(tenant.owner, '4829')).code).toBe('request.invalid');
    expect((await setPin(tenant.owner, '123456')).problem.fields).toEqual([
      { path: 'pin', code: 'pin.too_simple' },
    ]);
    expect((await setPin(tenant.owner, PIN)).status).toBe(204);
  });
});

describe('supervisor approval', () => {
  it('is announced, lets one action through once, and names the supervisor', async () => {
    const { seller, supervisor, tenant } = await shop();
    const subjectId = randomUUID();
    const action = { subjectId, exposure: '561200.0000' };

    const refused = await act(seller.cookie, action);
    expect(refused.status).toBe(403);
    expect(refused.problem.approvable).toBe('company.dossier.manage');

    const approval = await ask(seller.cookie, {
      subjectId,
      facts: { exposure: '561200.0000' },
      reason: 'Client de confiance',
    });
    expect(approval.status).toBe(200);
    const done = await act(seller.cookie, action, approval.body.token);
    expect(done.body.approvedBy).toBe(supervisor.id);
    expect((await act(seller.cookie, action, approval.body.token)).code).toBe(
      'auth.approval_invalid',
    );
    // Whoever holds the right needs nobody.
    expect((await act(tenant.owner, action)).body.approvedBy).toBeNull();

    const log = await world.db.withTenant(tenant, (tx) =>
      tx.auditLog.findMany({ where: { action: 'auth.approval.granted' } }),
    );
    expect(log).toHaveLength(1);
    expect(log[0]?.after).toMatchObject({
      approvedBy: 'super',
      facts: { exposure: '561200.0000' },
    });
    expect(JSON.stringify(log)).not.toContain(PIN);
  });

  it('covers only what the supervisor saw', async () => {
    const { seller, supervisor, tenant } = await shop();
    const subjectId = randomUUID();
    const facts = { exposure: '100.0000' };
    const other = await world.addUser(tenant, 'other', [
      { roleId: tenant.roles.SALES, dossierId: null },
    ]);
    const { token } = (await ask(seller.cookie, { subjectId, facts })).body;
    const action = { subjectId, exposure: '100.0000' };
    const attempts = [
      await act(seller.cookie, { ...action, exposure: '999999.0000' }, token),
      await act(seller.cookie, { ...action, subjectId: randomUUID() }, token),
      await act(other.cookie, action, token),
      await act(seller.cookie, action, token, tenant.b),
      await act(seller.cookie, action, 'not-a-token'),
      await act(seller.cookie, action, randomUUID()),
    ];
    for (const attempt of attempts) expect(attempt.code).toBe('auth.approval_invalid');
    expect((await act(seller.cookie, action, token)).body.approvedBy).toBe(supervisor.id);
  });

  it('expires after two minutes', async () => {
    const { seller } = await shop();
    const subjectId = randomUUID();
    const { token } = (await ask(seller.cookie, { subjectId, facts: { exposure: '1' } })).body;
    world.advance(2 * MINUTE);
    expect((await act(seller.cookie, { subjectId, exposure: '1' }, token)).code).toBe(
      'auth.approval_invalid',
    );
  });

  it('survives an action that fails, and serves only one of many at once', async () => {
    const { seller } = await shop();
    const subjectId = randomUUID();
    const action = { subjectId, exposure: '1' };
    const { token } = (await ask(seller.cookie, { subjectId, facts: { exposure: '1' } })).body;
    expect((await act(seller.cookie, { ...action, fail: true }, token)).code).toBe(
      'resource.invalid_state',
    );
    const answers = await Promise.all(
      Array.from({ length: 8 }, () => act(seller.cookie, action, token)),
    );
    expect(answers.filter((a) => a.status === 200)).toHaveLength(1);
  });

  it('gives one answer for a wrong PIN, name, company or self-approval', async () => {
    const { seller, supervisor, tenant } = await shop();
    const subjectId = randomUUID();
    const attempts = [
      await ask(seller.cookie, { subjectId, pin: '482916' }),
      await ask(seller.cookie, { subjectId, username: 'nobody' }),
      await ask(seller.cookie, { subjectId, username: 'patron' }),
      await ask(seller.cookie, { subjectId }, tenant.b),
      await ask(supervisor.cookie, { subjectId }),
    ];
    for (const attempt of attempts) {
      expect([attempt.status, attempt.code]).toEqual([403, 'auth.approval_invalid']);
    }
  });

  it('cannot lend a right that is not meant to be lent', async () => {
    const { seller } = await shop();
    const answer = await ask(seller.cookie, {
      subjectId: randomUUID(),
      permission: 'auth.user.manage',
    });
    expect(answer.code).toBe('auth.forbidden');
  });

  it('stops guessing after five PINs, whoever tries', async () => {
    const { seller } = await shop();
    const subjectId = randomUUID();
    const codes = await Promise.all(
      Array.from({ length: 9 }, (_, i) => ask(seller.cookie, { subjectId, pin: `70481${i}` })),
    );
    expect(codes.filter((c) => c.code === 'auth.approval_invalid')).toHaveLength(5);
    expect((await ask(seller.cookie, { subjectId })).code).toBe('request.rate_limited');
    world.advance(15 * MINUTE);
    expect((await ask(seller.cookie, { subjectId })).status).toBe(200);
  });

  it('cannot be rewritten, even by the application itself', async () => {
    const { seller, tenant } = await shop();
    const subjectId = randomUUID();
    const { token } = (await ask(seller.cookie, { subjectId, facts: { exposure: '1' } })).body;
    await expect(
      world.db.withTenant(tenant, (tx) =>
        tx.supervisorApproval.updateMany({ where: { id: token }, data: { facts: {} } }),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      world.db.withTenant(tenant, (tx) => tx.supervisorApproval.deleteMany({})),
    ).rejects.toThrow(/permission denied/);
  });
});
