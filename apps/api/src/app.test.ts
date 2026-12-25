import { api, platform, type Endpoint } from '@zaki/contracts';
import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { createMemoryCache } from './platform/cache/index.js';
import { loadConfig } from './platform/config/index.js';
import type { Database } from './platform/database/index.js';

const key = () =>
  generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const config = (over: NodeJS.ProcessEnv = {}) =>
  loadConfig({
    ZAKI_ROLE: 'cloud',
    ZAKI_PUBLIC_URL: 'https://zaki.test',
    DB_APP_PASSWORD: 'x',
    DB_PLATFORM_PASSWORD: 'x',
    DB_READONLY_PASSWORD: 'x',
    SESSION_SECRET: 's'.repeat(32),
    LICENSE_SIGNING_KEY: key(),
    CLOUD_NODE_KEY: key(),
    ...over,
  });
/** Creating the application must not touch the database. */
const db = new Proxy({} as Database, {
  get: (_, name) => {
    throw new Error(`createApp used db.${String(name)}`);
  },
});

/** Finds endpoints at any depth of the exported groups. */
function declared(value: unknown): Endpoint[] {
  if (typeof value !== 'object' || value === null) return [];
  if ('path' in value && 'access' in value) return [value as Endpoint];
  return Object.values(value).flatMap(declared);
}

describe('the application', () => {
  const app = createApp({ config: config(), db, cache: createMemoryCache() });
  const bound = app.modules.flatMap((m) => m.routes ?? []).map((r) => r.endpoint);
  const address = (e: Endpoint) => `${e.method} ${e.path}`;

  it('serves every declared endpoint exactly once, and nothing else', () => {
    const wanted = [...declared(api), ...declared(platform)];
    expect(wanted.length).toBeGreaterThan(50);
    expect(bound.map(address).sort()).toEqual(wanted.map(address).sort());
    expect(new Set(bound.map((e) => e.id)).size).toBe(bound.length);
  });

  it('keeps every address inside the audience it belongs to', () => {
    for (const e of bound) {
      const prefix = e.path.startsWith('/platform/v1/') ? 'platform' : 'tenant';
      expect([prefix, 'public']).toContain(e.access.audience);
    }
  });

  it('refuses to start as a local server in this phase', () => {
    const local = config({ ZAKI_ROLE: 'local', LICENSE_SIGNING_KEY: '', CLOUD_NODE_KEY: '' });
    expect(() => createApp({ config: local, db, cache: createMemoryCache() })).toThrow('Phase 5');
  });
});
