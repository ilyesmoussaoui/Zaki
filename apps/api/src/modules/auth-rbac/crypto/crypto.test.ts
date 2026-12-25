import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { Argon2Hasher } from './hasher.js';
import { pepperPin } from './pin-pepper.js';
import { open, seal } from './secret-box.js';

describe('secret box', () => {
  const key = randomBytes(32);

  it('opens what it sealed, for the same owner and key only', () => {
    const sealed = seal(key, 'user-1', Buffer.from('secret'));
    expect(open(key, 'user-1', sealed).toString()).toBe('secret');
    expect(() => open(key, 'user-2', sealed)).toThrow();
    expect(() => open(randomBytes(32), 'user-1', sealed)).toThrow();
  });

  it('detects a changed ciphertext', () => {
    const [version = '', data = ''] = seal(key, 'u', Buffer.from('secret')).split('.');
    const raw = Buffer.from(data, 'base64url');
    raw.writeUInt8(raw.readUInt8(14) ^ 1, 14);
    expect(() => open(key, 'u', `${version}.${raw.toString('base64url')}`)).toThrow();
  });
});

describe('PIN pepper', () => {
  it('gives two users, tenants or keys different values for the same PIN', () => {
    const key = randomBytes(32);
    const values = [
      pepperPin(key, 't', 'a', '482915'),
      pepperPin(key, 't', 'b', '482915'),
      pepperPin(key, 'u', 'a', '482915'),
      pepperPin(randomBytes(32), 't', 'a', '482915'),
    ];
    expect(new Set(values).size).toBe(4);
  });
});

describe('Argon2Hasher', () => {
  const hasher = new Argon2Hasher();

  it('uses argon2id with the RFC 9106 parameters', async () => {
    expect(await hasher.hash('x')).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=4\$/);
  });

  it('verifies, refuses, and answers false for an unknown account', async () => {
    const hash = await hasher.hash('quatre camions');
    expect(await hasher.verify(hash, 'quatre camions')).toBe(true);
    expect(await hasher.verify(hash, 'quatre camion')).toBe(false);
    expect(await hasher.verify(null, 'no account has this secret')).toBe(false);
  });

  it('notices hashes made with other parameters', async () => {
    const old = await new Argon2Hasher({ memoryCost: 1024, timeCost: 1, parallelism: 1 }).hash('x');
    expect(hasher.isOutdated(old)).toBe(true);
    expect(hasher.isOutdated(await hasher.hash('x'))).toBe(false);
  });

  it('completes a burst larger than its limit', async () => {
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => hasher.hash(`s${i}`)));
    expect(new Set(results).size).toBe(12);
  });
});
