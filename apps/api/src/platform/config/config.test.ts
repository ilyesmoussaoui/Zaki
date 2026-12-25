import { generateKeyPairSync } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from './index.js';

const pem = (type: 'ed25519' | 'x25519') =>
  (type === 'ed25519' ? generateKeyPairSync('ed25519') : generateKeyPairSync('x25519')).privateKey
    .export({ type: 'pkcs8', format: 'pem' })
    .toString();
const local = {
  ZAKI_ROLE: 'local',
  ZAKI_PUBLIC_URL: 'https://zaki.test',
  DB_APP_PASSWORD: 'p@ss/word',
  SESSION_SECRET: 's'.repeat(32),
};
const cloud = {
  ...local,
  ZAKI_ROLE: 'cloud',
  DB_PLATFORM_PASSWORD: 'x',
  DB_READONLY_PASSWORD: 'x',
  CLOUD_NODE_KEY: pem('ed25519'),
  LICENSE_SIGNING_KEY: pem('ed25519'),
};

describe('loadConfig', () => {
  it('reads a mounted secret before a variable, and escapes it in the address', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'zaki-')), 'pw');
    writeFileSync(file, 'from file\n');
    expect(loadConfig(local).database.app).toContain('zaki_app:p%40ss%2Fword@');
    const c = loadConfig({ ...local, DB_APP_PASSWORD_FILE: file });
    expect(c.database.app).toContain('zaki_app:from%20file@');
  });
  it('never accepts the licence key on a local server', () => {
    expect(() => loadConfig({ ...local, LICENSE_SIGNING_KEY: cloud.LICENSE_SIGNING_KEY })).toThrow(
      'never',
    );
    expect(loadConfig(local).licenseSigning).toBeNull();
  });
  it('refuses a cloud server with something missing', () => {
    expect(loadConfig(cloud).licenseSigning?.publicKeyPem).toContain('PUBLIC KEY');
    for (const name of [
      'DB_PLATFORM_PASSWORD',
      'DB_READONLY_PASSWORD',
      'CLOUD_NODE_KEY',
      'LICENSE_SIGNING_KEY',
    ]) {
      expect(() => loadConfig({ ...cloud, [name]: '' })).toThrow(name);
    }
    expect(() => loadConfig({ ...cloud, CLOUD_NODE_KEY: pem('x25519') })).toThrow('Ed25519');
  });
  it('refuses a short secret and derives a stable key per purpose', () => {
    expect(() => loadConfig({ ...local, SESSION_SECRET: 'short' })).toThrow('32');
    const { key } = loadConfig(local);
    expect(key('pin')).toHaveLength(32);
    expect(key('pin').equals(loadConfig(local).key('pin'))).toBe(true);
    expect(key('pin').equals(key('totp'))).toBe(false);
  });
});
