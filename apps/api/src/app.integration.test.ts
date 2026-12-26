import {
  api,
  ApiError,
  createClient,
  endpoint,
  platform,
  type ApiClient,
  type EntitlementSnapshot,
} from '@zaki/contracts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHmac, generateKeyPairSync, type KeyObject } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp } from './app.js';
import { createRedisCache, type Cache } from './platform/cache/index.js';
import { loadConfig } from './platform/config/index.js';
import { buildServer } from './platform/http/index.js';
import { route, type ApiModule } from './platform/kernel/index.js';
import { createTestDatabase, type TestDatabase } from './testing/index.js';

/**
 * The path a vendor and a customer really take, through two API servers that share only
 * PostgreSQL and Redis. Nothing is replaced: passwords, authenticator codes, cookies,
 * signatures and policies are the real ones.
 */
const lots = endpoint({
  id: 'probe.lots',
  method: 'GET',
  path: '/api/v1/probe-lots',
  access: { audience: 'tenant', gate: { module: 'batch_fefo' } },
  response: z.object({ ok: z.boolean() }),
});
/** Stands in for the first business module, which arrives in Phase 2. */
const probe: ApiModule = { name: 'probe', routes: [route(lots, async () => ({ ok: true }))] };

const redis = new URL(process.env.TEST_REDIS_URL ?? 'redis://localhost:6379');
const pem = (key: KeyObject) => key.export({ type: 'pkcs8', format: 'pem' }).toString();
const licenseKey = generateKeyPairSync('ed25519');
const storage = mkdtempSync(join(tmpdir(), 'zaki-app-'));
const config = loadConfig({
  ZAKI_ROLE: 'cloud',
  ZAKI_PUBLIC_URL: 'https://zaki.test',
  DB_APP_PASSWORD: 'x',
  DB_PLATFORM_PASSWORD: 'x',
  DB_READONLY_PASSWORD: 'x',
  SESSION_SECRET: 's'.repeat(32),
  LICENSE_SIGNING_KEY: pem(licenseKey.privateKey),
  CLOUD_NODE_KEY: pem(generateKeyPairSync('ed25519').privateKey),
  LOG_LEVEL: 'silent',
  STORAGE_PATH: storage,
});

let t: TestDatabase;
const opened: { server: FastifyInstance; cache: Cache; modules: readonly ApiModule[] }[] = [];
/** Moves on by one authenticator step for each code, because a code works only once. */
let now = new Date();

async function startServer() {
  const cache = createRedisCache(
    { host: redis.hostname, port: Number(redis.port || 6379) },
    () => undefined,
  );
  const app = createApp({ config, db: t.db, cache });
  const modules = [...app.modules, probe];
  const server = await buildServer({
    ...app,
    config,
    db: t.db,
    cache,
    modules,
    clock: () => now,
    drainMs: 200,
  });
  for (const module of modules) await module.start?.();
  opened.push({ server, cache, modules });
  return { app, address: await server.listen({ port: 0, host: '127.0.0.1' }) };
}

/** A browser: keeps cookies, and can move from one server to the other. */
function browser() {
  const jar = new Map<string, string>();
  const at =
    (baseUrl: string): ApiClient =>
    (e, input, options) =>
      createClient({
        baseUrl,
        fetch: async (url, init) => {
          const headers = new Headers(init?.headers);
          headers.set('cookie', [...jar].map(([k, v]) => `${k}=${v}`).join('; '));
          const response = await fetch(url, { ...init, headers });
          for (const line of response.headers.getSetCookie()) {
            const [, name = '', value = ''] = /^([^=]+)=([^;]*)/.exec(line) ?? [];
            if (value) jar.set(name, value);
            else jar.delete(name);
          }
          return response;
        },
      })(e, input, options);
  return { at, jar };
}
const failure = (call: Promise<unknown>) =>
  call.then(
    () => 'accepted',
    (e: unknown) => (e instanceof ApiError ? `${e.problem.status} ${e.problem.code}` : String(e)),
  );

/** RFC 6238, written again here so that the server is not checked against itself. */
function totp(secret: string): string {
  now = new Date(now.getTime() + 30_000);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret].map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map((b) => Number.parseInt(b, 2)));
  const step = Buffer.alloc(8);
  step.writeBigUInt64BE(BigInt(Math.floor(now.getTime() / 30_000)));
  const mac = createHmac('sha1', key).update(step).digest();
  const offset = (mac.at(-1) ?? 0) & 15;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

async function firstLogin(call: ApiClient, email: string, temporary: string, next: string) {
  const first = await call(platform.platformSession.login, {
    body: { email, password: temporary },
  });
  if (first.step !== 'TOTP_ENROLMENT') throw new Error(`Expected an enrolment, got ${first.step}`);
  const done = await call(platform.platformSession.login, {
    body: { email, password: temporary, totp: totp(first.secret), newPassword: next },
  });
  expect(done.step).toBe('DONE');
  return first.secret;
}

let one: string;
let two: string;
let owner: ApiClient;
let ownerSecret: string;
const vendor = browser();
const customer = browser();
let tenantId: string;

beforeAll(async () => {
  t = await createTestDatabase();
  const a = await startServer();
  one = a.address;
  two = (await startServer()).address;
  const account = await a.app.auth.restorePlatformOwner(
    { email: 'owner@vendor.test', fullName: 'First Owner' },
    now,
  );
  owner = vendor.at(one);
  ownerSecret = await firstLogin(
    owner,
    account.email,
    account.temporaryPassword,
    'a long vendor passphrase',
  );
});
afterAll(async () => {
  for (const { server, cache, modules } of opened) {
    await server.close();
    for (const module of modules) await module.stop?.();
    await cache.close();
  }
  await t?.close();
  rmSync(storage, { recursive: true });
});

describe('Phase 1, end to end', () => {
  it('asks an administrator for a code at every login, and accepts each code once', async () => {
    const again = browser().at(two);
    const body = { email: 'owner@vendor.test', password: 'a long vendor passphrase' };
    expect(await again(platform.platformSession.login, { body })).toEqual({
      step: 'TOTP_REQUIRED',
    });
    const code = totp(ownerSecret);
    expect(
      (await again(platform.platformSession.login, { body: { ...body, totp: code } })).step,
    ).toBe('DONE');
    expect(
      await failure(again(platform.platformSession.login, { body: { ...body, totp: code } })),
    ).toBe('401 auth.invalid_credentials');
  });

  it('opens a customer, whose owner logs in and chooses a password', async () => {
    const created = await owner(platform.tenants.create, {
      body: {
        slug: 'el-baraka',
        displayName: 'El Baraka Distribution',
        preset: 'GROSSISTE_PRO',
        start: { kind: 'TRIAL', days: 30 },
        dossier: {
          code: 'MAIN',
          legalName: 'SARL El Baraka',
          legalForm: 'SARL',
          rc: '16/00-1234567B20',
          nif: '002016123456789',
          nis: '002016010012345',
          ai: '16012345678',
          address: '12 rue des Frères Bouadou, Bir Mourad Raïs',
          wilayaCode: '16',
        },
        owner: { username: 'karim', fullName: 'Karim Haddad' },
      },
    });
    tenantId = created.tenant.id;
    const password = created.owner?.temporaryPassword ?? '';
    const call = customer.at(one);
    await call(api.session.login, { body: { tenant: 'el-baraka', username: 'karim', password } });
    expect(await failure(call(api.users.list, { query: {} }))).toBe(
      '403 auth.password_change_required',
    );
    await call(api.session.changePassword, {
      body: { current: password, next: 'a long customer passphrase' },
    });
    expect((await call(api.users.list, { query: {} })).items).toHaveLength(1);
  });

  it('keeps the two kinds of session apart', async () => {
    expect(await failure(customer.at(one)(platform.tenants.list, { query: {} }))).toBe(
      '401 auth.unauthenticated',
    );
    expect(await failure(vendor.at(one)(api.session.me, {}))).toBe('401 auth.unauthenticated');
  });

  const switchLots = (state: 'ON' | 'OFF') => grant({ modules: { batch_fefo: { state } } });
  const grant = async (change: object) => {
    const params = { id: tenantId };
    const { previewToken } = await owner(platform.entitlements.preview, { params, body: change });
    await owner(platform.entitlements.apply, {
      params,
      body: { ...change, previewToken, reason: 'Asked by the customer on the phone' },
    });
  };

  it('switches a module off on both servers in under five seconds, and tells the screens', async () => {
    const elsewhere = customer.at(two);
    await switchLots('ON');
    await expect.poll(() => failure(elsewhere(lots, {})), { timeout: 5000 }).toBe('accepted');

    const stop = new AbortController();
    const cookie = [...customer.jar].map(([k, v]) => `${k}=${v}`).join('; ');
    const stream = await fetch(`${two}/api/v1/signals`, {
      headers: { cookie },
      signal: stop.signal,
    });
    const reader = stream.body!.pipeThrough(new TextDecoderStream()).getReader();
    expect((await reader.read()).value).toContain('event: hello');

    await switchLots('OFF');
    const started = Date.now();
    expect((await reader.read()).value).toBe('event: signal\ndata: entitlements\n\n');
    await expect
      .poll(() => failure(elsewhere(lots, {})), { timeout: 5000, interval: 20 })
      .toBe('404 resource.not_found');
    expect(Date.now() - started).toBeLessThan(5000);
    stop.abort();

    const snapshot: EntitlementSnapshot = await elsewhere(api.session.entitlements, {});
    expect(snapshot.modules.batch_fefo).toBe(false);
  });

  it('opens an account with units, price tiers, a warehouse, a cashbox and expense categories', async () => {
    const [ready] = await t.sql(
      `SELECT (SELECT count(*)::int FROM units WHERE tenant_id = $1) AS units,
              (SELECT count(*)::int FROM price_tiers WHERE tenant_id = $1) AS tiers,
              (SELECT count(*)::int FROM warehouses WHERE tenant_id = $1 AND is_default) AS warehouses,
              (SELECT string_agg(name || '/' || name_ar, ',') FROM treasury_accounts
                WHERE tenant_id = $1 AND kind = 'CASHBOX') AS cashboxes,
              (SELECT count(*)::int FROM expense_categories
                WHERE tenant_id = $1 AND name_ar IS NOT NULL) AS categories,
              (SELECT count(*)::int FROM expense_categories WHERE tenant_id = $1
                AND gl_account_code !~ '^(6|421$)') AS odd,
              (SELECT used::int FROM quota_usages
                WHERE tenant_id = $1 AND quota_key = 'max_warehouses') AS counted`,
      [tenantId],
    );
    expect(ready).toEqual({
      units: 4,
      tiers: 4,
      warehouses: 1,
      cashboxes: 'Caisse 1/الصندوق 1',
      categories: 13,
      odd: 0,
      counted: 1,
    });
  });

  it('keeps a logo added on one server and shows it on the other', async () => {
    const call = customer.at(one);
    const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3);
    const { version, logoFileId } = await call(api.company.read, {});
    expect(logoFileId).toBeNull();
    expect(await failure(call(api.company.logo, {}))).toBe('404 resource.not_found');
    const file = await call(api.files.upload, { query: { name: 'شعار.png' }, body: png });
    expect(file).toMatchObject({ mimeType: 'image/png', sizeBytes: png.length });
    const saved = await call(api.company.update, {
      body: { version, logoFileId: file.id, website: 'elbaraka.example', phone: '' },
    });
    expect(saved).toMatchObject({ website: 'elbaraka.example', phone: null, version: version + 1 });
    expect(await customer.at(two)(api.company.logo, {})).toEqual({
      name: 'شعار.png',
      mimeType: 'image/png',
      bytes: png,
    });
    const used = await t.sql(
      "SELECT used FROM quota_usages WHERE tenant_id = $1 AND quota_key = 'storage_mb'",
      [tenantId],
    );
    expect(used).toEqual([{ used: String(png.length) }]);
  });

  it('lets the company choose what its vans hand over only once the vendor opened it', async () => {
    const call = customer.at(one);
    const choose = async (mode: 'BL_THEN_FACTURE' | 'DIRECT_FACTURE') => {
      const { version } = await call(api.company.read, {});
      return call(api.company.update, { body: { version, vanIssueMode: mode } });
    };
    expect(await call(api.company.read, {})).not.toHaveProperty('vanIssueMode');
    expect(await failure(choose('DIRECT_FACTURE'))).toMatch(/^4/);

    await grant({
      modules: { cash_van_dsd: { state: 'ON' } },
      flags: { enable_van_direct_invoicing: { state: 'ON' } },
    });
    await expect
      .poll(async () => (await call(api.company.read, {})).vanIssueMode, { timeout: 5000 })
      .toBe('BL_THEN_FACTURE');
    expect((await choose('DIRECT_FACTURE')).vanIssueMode).toBe('DIRECT_FACTURE');
    const back = await choose('BL_THEN_FACTURE');
    expect(back.vanIssueMode).toBe('BL_THEN_FACTURE');
  });

  it('gives the customer the commitment that the vendor signed, and never cleans it away', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.7 signed by the publisher');
    const params = { id: tenantId };
    const query = { appVersion: '1.0.0', issuedOn: '2026-01-05' };
    const issue = (body: Uint8Array<ArrayBuffer>) =>
      owner(platform.publisherCommitments.issue, { params, query, body });
    expect(await failure(issue(new TextEncoder().encode('a text')))).toBe('400 request.invalid');
    const { id } = await issue(pdf);
    // The first is final: the customer may already have shown it.
    expect(await failure(issue(pdf))).toBe('409 resource.already_exists');

    const call = customer.at(two);
    expect((await call(api.integrity.commitments, {})).items).toEqual([{ id, ...query }]);
    const read = () => call(api.integrity.commitmentDocument, { params: { id } });
    expect(await read()).toEqual({
      name: 'engagement-zaki-1.0.0.pdf',
      mimeType: 'application/pdf',
      bytes: pdf,
    });
    const cleaning = opened[0]?.modules
      .flatMap((module) => module.jobs ?? [])
      .find((job) => job.name === 'files.delete-unregistered');
    if (!cleaning) throw new Error('The cleaning job is missing');
    await cleaning.run(new Date(Date.now() + 3 * 24 * 60 * 60 * 1000));
    expect((await read()).bytes).toEqual(pdf);
  });

  it('refuses a stale change, half an authorisation and a page disguised as a file', async () => {
    const call = customer.at(one);
    const change = (body: object) =>
      failure(call(api.company.update, { body: { version: 2, ...body } }));
    expect(await change({ version: 1, phone: '021 00 00 00' })).toBe(
      '409 resource.version_conflict',
    );
    expect(await change({ blAuthorizationNo: '14/2026' })).toBe('400 request.invalid');
    expect(await change({ logoFileId: tenantId })).toBe('400 request.invalid');
    // Heavier than what the print engine accepts: it would stop every invoice from printing.
    const heavy = new Uint8Array(api.LOGO_MAX_BYTES + 1);
    heavy.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const { id } = await call(api.files.upload, { query: { name: 'grand.png' }, body: heavy });
    expect(await change({ logoFileId: id })).toBe('400 request.invalid');
    const html = new TextEncoder().encode('<html><script>alert(1)</script>');
    expect(await failure(call(api.files.upload, { query: { name: 'logo.png' }, body: html }))).toBe(
      '400 request.invalid',
    );
  });

  it('lets support look, visibly, and never write', async () => {
    const agent = browser();
    for (const [k, v] of vendor.jar) agent.jar.set(k, v);
    await agent.at(one)(platform.impersonations.start, {
      params: { id: tenantId },
      body: { reason: 'Ticket 42: the user list looks empty' },
    });
    const call = agent.at(one);
    expect((await call(api.users.list, { query: {} })).items).toHaveLength(1);
    expect((await call(api.session.me, {})).impersonation).toMatchObject({ agent: 'First Owner' });
    expect(
      await failure(call(api.session.setPin, { body: { password: 'x', pin: '482916' } })),
    ).toBe('403 tenant.read_only');
    const rows = await t.sql(
      'SELECT reason FROM audit_logs WHERE tenant_id = $1 AND reason IS NOT NULL',
      [tenantId],
    );
    expect(rows.map((r) => r.reason)).toContain('Ticket 42: the user list looks empty');
  });

  it('publishes a legal ruleset only after a second person has approved its exact content', async () => {
    await owner(platform.platformUsers.create, {
      body: {
        email: 'second@vendor.test',
        fullName: 'Second Admin',
        role: 'ADMIN',
        temporaryPassword: 'temporary passphrase one',
      },
    });
    const second = browser().at(one);
    const secret = await firstLogin(
      second,
      'second@vendor.test',
      'temporary passphrase one',
      'another vendor passphrase',
    );
    const { items } = await owner(platform.legalRulesets.list, {});
    const source = items.find((r) => r.code === 'DZ-2026')!;
    const params = { id: source.id };
    const detail = await owner(platform.legalRulesets.get, { params });
    const sha256 = detail.currentSha256;
    const publish = (call: ApiClient, code: string) =>
      call(platform.legalRulesets.publish, { params, body: { totp: code, sha256 } });

    expect(await failure(publish(owner, totp(ownerSecret)))).toBe(
      '409 fiscal.ruleset_not_approved',
    );
    const sourceChecked = 'Journal officiel, loi de finances 2026, checked page by page';
    expect(
      await failure(
        second(platform.legalRulesets.approve, {
          params,
          body: { totp: '000000', sha256, sourceChecked },
        }),
      ),
    ).toBe('401 auth.invalid_credentials');
    await second(platform.legalRulesets.approve, {
      params,
      body: { totp: totp(secret), sha256, sourceChecked },
    });
    await publish(owner, totp(ownerSecret));
    expect((await owner(platform.legalRulesets.get, { params })).status).toBe('PUBLISHED');
  });

  it('ends the session at logout', async () => {
    const call = customer.at(one);
    await call(api.session.logout, {});
    expect(await failure(call(api.session.me, {}))).toBe('401 auth.unauthenticated');
  });
});
