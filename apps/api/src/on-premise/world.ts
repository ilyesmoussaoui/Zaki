import type { PlatformRole } from '@zaki/contracts';
import type { FastifyInstance } from 'fastify';
import { generateKeyPairSync, type KeyObject } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { createApp, createSetupSite, type App, type AppParts, type Site } from '../app.js';
import { nodeFolder, openInstallation } from '../modules/node-sync/index.js';
import { createMemoryCache } from '../platform/cache/index.js';
import { loadConfig } from '../platform/config/index.js';
import { buildServer } from '../platform/http/index.js';
import type { ApiModule, PlatformIdentity } from '../platform/kernel/index.js';
import { diskStore } from '../platform/storage/index.js';
import { createTestDatabase, newId, publishLegalRulesets } from '../testing/index.js';

const pem = (key: KeyObject) => key.export({ type: 'pkcs8', format: 'pem' }).toString();
const CLOUD = 'https://cloud.zaki.test';
const passwords = {
  DB_APP_PASSWORD: 'x',
  DB_PLATFORM_PASSWORD: 'x',
  DB_READONLY_PASSWORD: 'x',
  SESSION_SECRET: 's'.repeat(32),
  LOG_LEVEL: 'silent',
};

export interface Json {
  [key: string]: Json | undefined;
}

/** The vendor's cloud, and as many customer servers as a test needs, each with its database. */
export async function startWorld() {
  const root = mkdtempSync(join(tmpdir(), 'zaki-world-'));
  const vendor = generateKeyPairSync('ed25519');
  const trustedKeys = [vendor.publicKey.export({ type: 'spki', format: 'pem' }).toString()];
  const closing: (() => Promise<unknown>)[] = [];

  const t = await createTestDatabase();
  await publishLegalRulesets(t);
  const id = await newId(t);
  const email = 'owner@vendor.test';
  await t.insert('platform_users', {
    id,
    email,
    full_name: 'Vendor',
    password_hash: '!',
    role: 'OWNER',
    mfa_enabled_at: new Date(),
  });
  const vendorUser: PlatformIdentity = {
    platformUserId: id,
    sessionId: id,
    email,
    fullName: 'Vendor',
    role: 'OWNER' satisfies PlatformRole,
  };
  const config = loadConfig({
    ...passwords,
    ZAKI_ROLE: 'cloud',
    ZAKI_PUBLIC_URL: CLOUD,
    LICENSE_SIGNING_KEY: pem(vendor.privateKey),
    CLOUD_NODE_KEY: pem(generateKeyPairSync('ed25519').privateKey),
    STORAGE_PATH: join(root, 'cloud'),
  });
  const cloudParts = { config, db: t.db, cache: createMemoryCache() };
  const cloudApp = createApp(cloudParts);
  const cloud = await buildServer({
    ...cloudParts,
    ...cloudApp,
    sessions: { ...cloudApp.sessions, readPlatform: async () => vendorUser },
  });

  /** The internet between the two. A test may cut it, or listen. */
  const internet = { isUp: true, requests: [] as { method: string; path: string }[] };
  const throughInternet: typeof fetch = async (input, init) => {
    if (!internet.isUp) throw new TypeError('fetch failed');
    const url = new URL(String(input));
    internet.requests.push({ method: init?.method ?? 'GET', path: url.pathname });
    const response = await cloud.inject({
      method: (init?.method ?? 'GET') as 'GET',
      url: url.pathname + url.search,
      headers: init?.headers as Record<string, string>,
      ...(init?.body ? { payload: init.body as string } : {}),
    });
    return new Response(response.statusCode === 204 ? null : response.body, {
      status: response.statusCode,
      headers: { 'content-type': String(response.headers['content-type'] ?? '') },
    });
  };

  async function vendorCall(method: 'GET' | 'POST' | 'PUT', path: string, body?: object | Buffer) {
    const response = await cloud.inject({
      method,
      url: `/platform/v1${path}`,
      ...(body
        ? {
            payload: body,
            headers: {
              'content-type': Buffer.isBuffer(body)
                ? 'application/octet-stream'
                : 'application/json',
            },
          }
        : {}),
    });
    return {
      status: response.statusCode,
      bytes: response.rawPayload,
      get body() {
        return response.json() as Json;
      },
    };
  }

  let count = 0;
  /** A customer who has worked in the cloud until now. */
  async function customer() {
    count += 1;
    const answer = await vendorCall('POST', '/tenants', {
      slug: `client-${count}`,
      displayName: `Client ${count}`,
      preset: 'GROSSISTE_PRO',
      start: { kind: 'TRIAL', days: 60 },
      dossier: {
        code: 'MAIN',
        legalName: `SARL Client ${count}`,
        legalForm: 'SARL',
        rc: '16/00-1234567B27',
        nif: `0016${String(count).padStart(11, '0')}`,
        nis: '001616010000001',
        ai: '16010000001',
        address: '1 rue Didouche Mourad, Alger',
        shareCapital: '1000000.1234',
        phone: '021 00 00 00',
        wilayaCode: '16',
      },
      owner: { username: 'patron', fullName: 'Le Patron' },
    });
    if (answer.status !== 201) throw new Error(JSON.stringify(answer.body));
    const tenantId = String(answer.body.tenant?.id);
    const [row] = await t.sql<{ dossier: string; owner: string }>(
      `SELECT d.id::text AS dossier, u.id::text AS owner FROM dossiers d JOIN users u USING (tenant_id) WHERE tenant_id = $1`,
      [tenantId],
    );
    if (!row) throw new Error('The customer has no company');
    return { tenantId, dossierId: row.dossier, userId: row.owner };
  }

  /** A machine at the customer's. `folder` is its own volume, `t` its database. */
  async function machine() {
    const name = `server-${closing.length}`;
    const own = await createTestDatabase();
    closing.push(() => own.close());
    const parts = (): AppParts => ({
      config: loadConfig({
        ...passwords,
        ZAKI_ROLE: 'local',
        ZAKI_PUBLIC_URL: 'https://zaki.local',
        ZAKI_CLOUD_URL: CLOUD,
        STORAGE_PATH: join(root, name, 'files'),
        NODE_STATE_PATH: join(root, name, 'node'),
      }),
      db: own.db,
      cache: createMemoryCache(),
      trustedKeys,
      fetch: throughInternet,
    });
    const folder = nodeFolder(join(root, name, 'node'));
    const open = () => openInstallation({ db: own.db, folder });

    const serve = async (site: Site): Promise<FastifyInstance> => {
      const { config: settings, db, cache } = parts();
      return buildServer({ config: settings, db, cache, ...site });
    };

    /** Goes through the first screen, as a person does. Returns the error code, if any. */
    async function activate(by: { code: string } | { file: Buffer }): Promise<string | null> {
      const found = await open();
      if (found.state === 'READY') throw new Error('Already activated');
      let done: (error: string | null) => void = () => undefined;
      const finished = new Promise<string | null>((resolve) => (done = resolve));
      const errors: unknown[] = [];
      const server = await serve(
        createSetupSite(parts(), {
          state: found.state,
          onActivated: () => done(null),
          onError: (error) => {
            errors.push(error);
            done('');
          },
        }),
      );
      const answer = await server.inject({
        method: 'POST',
        url: `/api/v1/installation/${'code' in by ? 'activate' : 'activate-from-file'}`,
        ...('code' in by
          ? { payload: by }
          : { payload: by.file, headers: { 'content-type': 'application/octet-stream' } }),
      });
      if (answer.statusCode !== 202) throw new Error(answer.body);
      const failed = await finished;
      const status = (
        await server.inject({ method: 'GET', url: '/api/v1/installation' })
      ).json<Json>();
      await server.close();
      if (failed === null) return null;
      const code = String(status.activation?.error);
      if (code === 'server.unexpected') throw errors[0];
      return code;
    }

    async function requestFile(code: string): Promise<Buffer> {
      const found = await open();
      if (found.state === 'READY') throw new Error('Already activated');
      const server = await serve(
        createSetupSite(parts(), {
          state: found.state,
          onActivated: () => undefined,
          onError: () => undefined,
        }),
      );
      const answer = await server.inject({
        method: 'POST',
        url: '/api/v1/installation/request',
        payload: { code },
      });
      await server.close();
      return answer.rawPayload;
    }

    /** The application, as it runs after the activation or a restart. */
    async function start() {
      const found = await open();
      if (found.state !== 'READY') throw new Error(`The server is ${found.state}`);
      const app: App = createApp({ ...parts(), server: found.identity });
      const job = app.modules
        .flatMap((m: ApiModule) => m.jobs ?? [])
        .find((j) => j.name === 'node-sync.exchange');
      let clock = Date.now();
      return {
        app,
        identity: found.identity,
        serve: (over: Partial<Site> = {}) => serve({ ...app, ...over }),
        /**
         * One contact with the cloud, due or not. A change waits for every transaction that is
         * older, and here other test files run theirs on the same PostgreSQL: then try again.
         */
        async sync() {
          for (let tries = 0; tries < 100; tries += 1) {
            clock += 10 * 60_000;
            await job?.run(new Date(clock));
            const [log] = await own.sql<{ n: string }>(
              'SELECT count(*)::text AS n FROM replication_log',
            );
            if (log?.n === '0') return;
            await sleep(100);
          }
          throw new Error('Some changes were never sealed');
        },
      };
    }
    return { t: own, folder, open, activate, requestFile, start, store: storeOf(name) };
  }
  const storeOf = (name: string) => diskStore(join(root, name, 'files'));

  async function register(tenantId: string) {
    const answer = await vendorCall('POST', `/tenants/${tenantId}/servers`, { name: 'Dépôt' });
    if (answer.status !== 201) throw new Error(JSON.stringify(answer.body));
    return { serverId: String(answer.body.id), code: String(answer.body.activation?.code) };
  }

  return {
    t,
    cloudApp,
    cloud,
    cloudStore: diskStore(join(root, 'cloud')),
    internet,
    vendorCall,
    customer,
    register,
    machine,
    async close() {
      await cloud.close();
      for (const close of closing) await close();
      await t.close();
      rmSync(root, { recursive: true, force: true });
    },
  };
}
export type World = Awaited<ReturnType<typeof startWorld>>;
