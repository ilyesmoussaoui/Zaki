import { platform } from '@zaki/contracts';
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hotp, totpStep } from '../domain/totp.js';
import { createWorld, DAY, HOUR, MINUTE, PASSWORD, TEMPORARY, type World } from './harness.js';

let world: World;
beforeAll(async () => {
  world = await createWorld();
});
afterAll(() => world.close());

const { platformSession, platformUsers } = platform;
const newEmail = () => `admin-${randomBytes(5).toString('hex')}@zaki.test`;

function decode32(text: string): Buffer {
  const bits = [...text]
    .map((c) => 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'.indexOf(c).toString(2).padStart(5, '0'))
    .join('');
  return Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
}
const codeNow = (secret: Buffer) => hotp(secret, totpStep(world.now()));
/** The phone shows a new code, so a used one can be followed by a fresh one. */
const nextCode = (secret: Buffer) => {
  world.advance(30_000);
  return codeNow(secret);
};

const login = (body: object, ip?: string) =>
  world.call(platformSession.login, { body }, ip ? { ip } : {});
const me = (cookie: string | undefined, ip?: string) =>
  world.call(platformSession.me, {}, { cookie, ...(ip ? { ip } : {}) });

async function enrol(email: string, temporary: string) {
  const first = await login({ email, password: temporary });
  if (first.body.step !== 'TOTP_ENROLMENT') throw new Error(`Unexpected step: ${first.code}`);
  const secret = decode32(first.body.secret);
  const done = await login({
    email,
    password: temporary,
    totp: codeNow(secret),
    newPassword: PASSWORD,
  });
  const cookie = world.cookieOf(done);
  if (!cookie) throw new Error(`Enrolment failed: ${done.code}`);
  return { email, secret, cookie };
}

async function createOwner() {
  const email = newEmail();
  const restored = await world.auth.restorePlatformOwner(
    { email, fullName: 'Fondateur' },
    world.now(),
  );
  return enrol(email, restored.temporaryPassword);
}

async function addAdmin(cookie: string, body: object = {}) {
  const email = newEmail();
  const created = await world.call(
    platformUsers.create,
    { body: { email, fullName: 'Un Admin', role: 'ADMIN', temporaryPassword: TEMPORARY, ...body } },
    { cookie },
  );
  expect(created.status).toBe(201);
  return created.body;
}
const update = (cookie: string, id: string, body: object) =>
  world.call(platformUsers.update, { params: { id }, body }, { cookie });

describe('enrolment', () => {
  it('needs a code from the new secret and a password of their own', async () => {
    const owner = await createOwner();
    const { email } = await addAdmin(owner.cookie);
    const first = await login({ email, password: TEMPORARY });
    expect(first.body).toMatchObject({ step: 'TOTP_ENROLMENT', passwordChange: true });
    expect(first.setCookie).toBeUndefined();
    if (first.body.step !== 'TOTP_ENROLMENT') return;
    const secret = decode32(first.body.secret);

    const wrong = await login({
      email,
      password: TEMPORARY,
      totp: '000000',
      newPassword: PASSWORD,
    });
    expect(wrong.code).toBe('auth.invalid_credentials');
    const missing = await login({ email, password: TEMPORARY, totp: codeNow(secret) });
    expect(missing.problem.fields).toEqual([{ path: 'newPassword', code: 'required' }]);
    const done = await login({
      email,
      password: TEMPORARY,
      totp: codeNow(secret),
      newPassword: PASSWORD,
    });
    expect(done.body.step).toBe('DONE');
    expect((await login({ email, password: TEMPORARY })).code).toBe('auth.invalid_credentials');
    expect((await login({ email, password: PASSWORD })).body).toEqual({ step: 'TOTP_REQUIRED' });
  });

  it('is no longer possible after three days', async () => {
    const owner = await createOwner();
    const { email } = await addAdmin(owner.cookie);
    world.advance(3 * DAY);
    expect((await login({ email, password: TEMPORARY })).code).toBe(
      'auth.temporary_password_expired',
    );
  });

  it('stores the secret encrypted', async () => {
    const owner = await createOwner();
    const row = await world.db.withPlatform((tx) =>
      tx.platformUser.findUniqueOrThrow({ where: { email: owner.email } }),
    );
    expect(row.mfaSecretEnc).toMatch(/^v1\./);
    expect(row.mfaSecretEnc).not.toContain(owner.secret.toString('base64url'));
  });
});

describe('platform login', () => {
  it('asks for a code every time and takes each code once', async () => {
    const owner = await createOwner();
    const credentials = { email: owner.email.toUpperCase(), password: PASSWORD };
    // The code used to enrol a moment ago.
    const replay = await login({ ...credentials, totp: codeNow(owner.secret) });
    expect(replay.code).toBe('auth.invalid_credentials');
    const totp = nextCode(owner.secret);
    const both = await Promise.all([
      login({ ...credentials, totp }),
      login({ ...credentials, totp }),
    ]);
    expect(both.map((a) => a.status).sort()).toEqual([200, 401]);
  });

  it('gives no hint that the password was right when the code is wrong too often', async () => {
    const owner = await createOwner();
    const attempt = () => login({ email: owner.email, password: PASSWORD, totp: '000000' });
    for (let i = 0; i < 5; i += 1) expect((await attempt()).code).toBe('auth.invalid_credentials');
    expect((await attempt()).code).toBe('request.rate_limited');
  });

  it('answers an unknown address like a wrong password', async () => {
    const owner = await createOwner();
    const [a, b] = [
      await login({ email: newEmail(), password: PASSWORD }),
      await login({ email: owner.email, password: 'wrong password' }),
    ];
    expect([a.status, a.code]).toEqual([b.status, b.code]);
  });

  it('closes after thirty idle minutes and after ten hours', async () => {
    const owner = await createOwner();
    for (let i = 0; i < 23; i += 1) {
      world.advance(25 * MINUTE);
      expect((await me(owner.cookie)).status).toBe(200);
    }
    world.advance(10 * HOUR - 23 * 25 * MINUTE);
    expect((await me(owner.cookie)).code).toBe('auth.unauthenticated');
    const idle = await createOwner();
    world.advance(30 * MINUTE);
    expect((await me(idle.cookie)).code).toBe('auth.unauthenticated');
  });

  it('keeps the two audiences apart', async () => {
    const [owner, tenant] = [await createOwner(), await world.createTenant()];
    expect((await me(tenant.owner)).status).toBe(401);
    const asPlatform = tenant.owner.replace('__Host-zaki_session', '__Host-zaki_platform');
    expect((await me(asPlatform)).status).toBe(401);
    const asTenant = owner.cookie.replace('__Host-zaki_platform', '__Host-zaki_session');
    const { api } = await import('@zaki/contracts');
    expect((await world.call(api.session.me, {}, { cookie: asTenant })).status).toBe(401);
  });

  it('honours the address allowlist at login and on every request', async () => {
    const owner = await createOwner();
    const { email, id } = await addAdmin(owner.cookie, { ipAllowlist: ['41.96.10.0/24'] });
    const admin = await enrol(email, TEMPORARY);
    expect((await me(admin.cookie)).status).toBe(200);
    expect((await me(admin.cookie, '105.1.1.1')).status).toBe(401);
    expect((await login({ email, password: PASSWORD }, '105.1.1.1')).code).toBe(
      'auth.invalid_credentials',
    );
    expect((await update(owner.cookie, id, { ipAllowlist: [] })).status).toBe(200);
    expect((await me(admin.cookie, '105.1.1.1')).status).toBe(200);
  });
});

describe('administrators', () => {
  it('are managed by owners only, who cannot weaken themselves', async () => {
    const owner = await createOwner();
    const { email, id } = await addAdmin(owner.cookie);
    const admin = await enrol(email, TEMPORARY);
    expect((await update(admin.cookie, id, { role: 'OWNER' })).code).toBe('auth.forbidden');
    const self = (await me(owner.cookie)).body.id;
    const attempts = [
      { role: 'ADMIN' },
      { isActive: false },
      { resetTotp: true },
      { temporaryPassword: TEMPORARY },
    ];
    for (const body of attempts) {
      expect((await update(owner.cookie, self, body)).code).toBe('auth.forbidden');
    }
    const locked = await update(owner.cookie, self, { ipAllowlist: ['10.0.0.0/8'] });
    expect(locked.problem.fields).toEqual([{ path: 'ipAllowlist', code: 'excludes_you' }]);
  });

  it('lose their sessions when disabled or reset', async () => {
    const owner = await createOwner();
    const { email, id } = await addAdmin(owner.cookie);
    const admin = await enrol(email, TEMPORARY);
    await update(owner.cookie, id, { resetTotp: true });
    expect((await me(admin.cookie)).status).toBe(401);
    const again = await login({ email, password: PASSWORD });
    expect(again.body).toMatchObject({ step: 'TOTP_ENROLMENT', passwordChange: false });
    await update(owner.cookie, id, { isActive: false });
    expect((await login({ email, password: PASSWORD })).code).toBe('auth.invalid_credentials');
  });

  it('leaves an owner when two demote each other at the same moment', async () => {
    for (let round = 0; round < 6; round += 1) {
      const [one, two] = [await createOwner(), await createOwner()];
      const [a, b] = [(await me(one.cookie)).body.id, (await me(two.cookie)).body.id];
      const answers = await Promise.all([
        update(one.cookie, b, { role: 'ADMIN' }),
        update(two.cookie, a, { role: 'ADMIN' }),
      ]);
      expect(answers.map((r) => r.status).sort()).toEqual([200, 403]);
    }
  });

  it('change their own password with a fresh code, which closes other screens', async () => {
    const owner = await createOwner();
    const other = await login({
      email: owner.email,
      password: PASSWORD,
      totp: nextCode(owner.secret),
    });
    const change = (totp: string) =>
      world.call(
        platformSession.changePassword,
        { body: { current: PASSWORD, next: 'six chariots rouges', totp } },
        { cookie: owner.cookie },
      );
    expect((await change(codeNow(owner.secret))).code).toBe('auth.invalid_credentials');
    expect((await change(nextCode(owner.secret))).status).toBe(204);
    expect((await me(owner.cookie)).status).toBe(200);
    expect((await me(world.cookieOf(other))).status).toBe(401);
  });

  it('confirm an irreversible step with a code that works once', async () => {
    const owner = await createOwner();
    const { id } = (await me(owner.cookie)).body;
    const confirm = (code: string) =>
      world.db.withPlatform((tx) => world.auth.verifyFreshTotp(tx, id, code, world.now()));
    await expect(confirm(codeNow(owner.secret))).rejects.toThrow('auth.invalid_credentials');
    const code = nextCode(owner.secret);
    await expect(confirm(code)).resolves.toBeUndefined();
    await expect(confirm(code)).rejects.toThrow('auth.invalid_credentials');
  });
});
