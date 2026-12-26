import { generateKeyPairSync, randomBytes } from 'node:crypto';
import type { PlatformRole } from '@zaki/contracts';
import { createMemoryCache, type Cache } from '../../../platform/cache/index.js';
import { buildServer } from '../../../platform/http/index.js';
import { AppError, type PlatformIdentity } from '../../../platform/kernel/index.js';
import type { ObjectStore } from '../../../platform/storage/index.js';
import { createTestDatabase, newId } from '../../../testing/index.js';
import {
  createCloudEntitlements,
  createLicenseSigner,
  type PreflightCheck,
} from '../../entitlements/index.js';
import { createAuth } from '../../auth-rbac/index.js';
import { createSuperAdmin, impersonationPort } from '../index.js';

export const GOOD_CODE = '246810';
const PUBLIC_URL = 'https://app.zaki.test';

export function keyPair() {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { privateKey, publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString() };
}

/** Files kept in memory. */
function memoryStore(): ObjectStore {
  const kept = new Map<string, Buffer>();
  return {
    put: async (key, bytes) => void kept.set(key, Buffer.from(bytes)),
    get: async (key) => kept.get(key) ?? null,
    delete: async (key) => void kept.delete(key),
    async *olderThan() {
      // Nothing here is old.
    },
  };
}

/** The whole path of a request: HTTP, roles, input, use case, and PostgreSQL with its policies. */
export async function startSuperAdmin(startAt = '2026-06-15T09:00:00Z') {
  const t = await createTestDatabase();
  const clock = { now: new Date(startAt) };
  const published: [string, string][] = [];
  const memory = createMemoryCache(() => clock.now.getTime());
  const cache: Cache = {
    ...memory,
    publish(channel, message) {
      published.push([channel, message]);
      return memory.publish(channel, message);
    },
  };
  /** What a later module would answer when it is asked whether it can be switched off. */
  const held = { count: 0 };
  const deposits: PreflightCheck = {
    module: 'packaging_deposits',
    run: async () => ({
      blockers: held.count ? [{ code: 'preflight.test.held', count: held.count }] : [],
      warnings: [],
    }),
  };
  const [licenceKey, nodeKey] = [keyPair(), keyPair()];
  const entitlements = createCloudEntitlements({
    db: t.db,
    cache,
    signer: createLicenseSigner(licenceKey),
    preflightChecks: [deposits],
  });
  const secret = randomBytes(32);
  const impersonation = impersonationPort(t);
  const auth = createAuth({
    config: { role: 'cloud', key: () => secret },
    db: t.db,
    cache,
    snapshots: entitlements.provider,
    quota: { take: async () => undefined, release: async () => undefined },
    impersonation,
  });
  const module = createSuperAdmin({
    db: t.db,
    cache,
    entitlements,
    provisionCompany: async () => undefined,
    auth: {
      provisionTenant: auth.provisionTenant,
      // Enrolling an authenticator is auth-rbac's business. Here one code is right.
      async verifyFreshTotp(_tx, _user, code) {
        if (code !== GOOD_CODE) throw new AppError('auth.invalid_credentials');
      },
    },
    config: { publicUrl: PUBLIC_URL, cloudNode: nodeKey, version: '1.0.0' },
    store: memoryStore(),
  });

  const people = new Map<string, PlatformIdentity>();
  const server = await buildServer({
    config: {
      publicUrl: PUBLIC_URL,
      trustedProxies: [],
      // A test never expects a 500, so its cause is printed.
      logLevel: 'error',
      key: () => secret,
    } as Parameters<typeof buildServer>[0]['config'],
    db: t.db,
    cache,
    sessions: {
      readTenant: auth.sessions.readTenant,
      readPlatform: async (cookies) => people.get(cookies.as ?? '') ?? null,
    },
    snapshots: entitlements.provider,
    modules: [entitlements.module, auth.module, module],
    clock: () => clock.now,
  });

  /** An administrator, and a function that sends requests as them. */
  async function signIn(role: PlatformRole, fullName: string = role) {
    const id = await newId(t);
    const email = `${id}@zaki.test`;
    await t.insert('platform_users', {
      id,
      email,
      full_name: fullName,
      password_hash: '!',
      role,
      mfa_enabled_at: clock.now,
    });
    people.set(id, { platformUserId: id, sessionId: id, email, fullName, role });
    const call = async (
      method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
      url: string,
      body?: object | Buffer,
    ) => {
      const response = await server.inject({
        method,
        url: `/platform/v1${url}`,
        cookies: { as: id },
        ...(body && { payload: body }),
        ...(Buffer.isBuffer(body) && { headers: { 'content-type': 'application/octet-stream' } }),
      });
      return {
        status: response.statusCode,
        body: (response.body === '' ? null : response.json()) as Json,
        setCookie: String(response.headers['set-cookie'] ?? ''),
      };
    };
    return Object.assign(call, { id });
  }

  return {
    t,
    clock,
    server,
    module,
    impersonation,
    held,
    published,
    signIn,
    async close() {
      await server.close();
      await t.close();
    },
  };
}

/** A response body, read freely in assertions. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Json = any;
export type Harness = Awaited<ReturnType<typeof startSuperAdmin>>;
export type Caller = Awaited<ReturnType<Harness['signIn']>>;

let companies = 0;
export function company(over: object = {}) {
  companies += 1;
  return {
    code: 'MAIN',
    legalName: `SARL Essai ${companies}`,
    legalForm: 'SARL',
    rc: '16/00-1234567B26',
    nif: String(1_616_000_000_000 + companies).padStart(15, '0'),
    nis: '001616010000001',
    ai: '16010000001',
    address: '1 rue Didouche Mourad, Alger',
    wilayaCode: '16',
    ...over,
  };
}
export function customer(slug: string, over: object = {}) {
  return {
    slug,
    displayName: `Client ${slug}`,
    preset: 'GROSSISTE_PRO',
    start: { kind: 'TRIAL', days: 30 },
    dossier: company(),
    owner: { username: 'patron', fullName: 'Karim Benali' },
    ...over,
  };
}
