import { generateKeyPairSync } from 'node:crypto';
import { SignJWT, UnsecuredJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { daysAfter, NOW, published, TENANT } from '../testing/fixtures.js';
import { testKey } from '../testing/keys.js';
import {
  createLicenseSigner,
  keyFingerprint,
  licenseStatus,
  LICENSE_ISSUER,
  LICENSE_TYPE,
  startsLater,
  supersedes,
  trustKeys,
  verifyLicense,
  type License,
} from './license.js';

const vendor = testKey();
const server = testKey();
const signer = createLicenseSigner(vendor);
const expected = {
  keys: trustKeys([vendor.publicKeyPem]),
  tenantId: TENANT,
  nodeFingerprint: keyFingerprint(server.publicKeyPem),
};
const license: License = {
  serial: 'serial-1',
  nodeFingerprint: expected.nodeFingerprint,
  issuedAt: NOW,
  expiresAt: daysAfter(NOW, 30),
  graceDays: 14,
  restricted: false,
  snapshot: published('DISTRIBUTEUR_CASHVAN', {
    modules: { payroll_hr: { state: 'ON', expiresAt: daysAfter(NOW, 10) } },
  }),
};
const reasonOf = async (token: string, changes: Partial<typeof expected> = {}) => {
  const check = await verifyLicense(token, { ...expected, ...changes });
  return check.ok ? 'accepted' : check.reason;
};

describe('verifyLicense', () => {
  it('gives back exactly what was signed, upcoming trial ends included', async () => {
    const check = await verifyLicense(await signer.sign(license), expected);
    expect(check).toEqual({ ok: true, license, keyId: signer.keyId });
  });

  it('refuses an edited entitlement list', async () => {
    const [header, body, signature] = (await signer.sign(license)).split('.');
    const claims = JSON.parse(Buffer.from(body ?? '', 'base64url').toString()) as {
      ent: { quotas: Record<string, unknown> };
    };
    claims.ent.quotas.max_users = null;
    const edited = Buffer.from(JSON.stringify(claims)).toString('base64url');
    expect(await reasonOf([header, edited, signature].join('.'))).toBe('bad_signature');
  });

  it('refuses a copy on another server, or for another customer', async () => {
    const token = await signer.sign(license);
    const copy = { nodeFingerprint: keyFingerprint(testKey().publicKeyPem) };
    expect(await reasonOf(token, copy)).toBe('other_server');
    const tenantId = '0197a000-0000-7000-8000-000000000002';
    expect(await reasonOf(token, { tenantId })).toBe('other_tenant');
  });

  it('refuses a key it does not trust, even when the token names a trusted one', async () => {
    const pirate = testKey();
    expect(await reasonOf(await createLicenseSigner(pirate).sign(license))).toBe('unknown_key');
    const disguised = await new SignJWT({})
      .setProtectedHeader({ alg: 'EdDSA', typ: LICENSE_TYPE, kid: signer.keyId })
      .sign(pirate.privateKey);
    expect(await reasonOf(disguised)).toBe('bad_signature');
  });

  it('never lets the token choose the algorithm', async () => {
    const unsigned = new UnsecuredJWT({}).setIssuer(LICENSE_ISSUER).encode();
    expect(await reasonOf(unsigned)).toBe('malformed');
    // The classic confusion: the public key used as a shared secret.
    const shared = await new SignJWT({})
      .setProtectedHeader({ alg: 'HS256', typ: LICENSE_TYPE, kid: signer.keyId })
      .sign(Buffer.from(vendor.publicKeyPem));
    expect(await reasonOf(shared)).toBe('malformed');
  });

  it('refuses a genuine token made for another purpose', async () => {
    const token = await new SignJWT({ sub: TENANT })
      .setProtectedHeader({ alg: 'EdDSA', typ: 'other+jwt', kid: signer.keyId })
      .sign(vendor.privateKey);
    expect(await reasonOf(token)).toBe('malformed');
  });

  it.each(['', 'x', 'a.b.c', '{}'])('refuses the text %j', async (text) => {
    expect(await reasonOf(text)).toBe('malformed');
  });

  it('accepts both keys while one replaces the other', async () => {
    const next = testKey();
    const keys = trustKeys([vendor.publicKeyPem, next.publicKeyPem]);
    expect(await reasonOf(await signer.sign(license), { keys })).toBe('accepted');
    expect(await reasonOf(await createLicenseSigner(next).sign(license), { keys })).toBe(
      'accepted',
    );
  });
});

describe('licenseStatus', () => {
  const at = (date: Date, recorded: Date | null = null) => licenseStatus(license, date, recorded);

  it('runs through valid, grace and lapsed at the exact instants', () => {
    const expiry = license.expiresAt.getTime();
    const graceEnd = daysAfter(license.expiresAt, 14).getTime();
    expect(at(new Date(expiry - 1)).state).toBe('VALID');
    expect(at(new Date(expiry)).state).toBe('GRACE');
    expect(at(new Date(graceEnd - 1)).state).toBe('GRACE');
    expect(at(new Date(graceEnd)).state).toBe('LAPSED');
    expect(at(NOW).graceEndsAt).toBe(new Date(graceEnd).toISOString());
  });

  it('does not come back to life when the clock is turned back', () => {
    const lastInvoice = daysAfter(NOW, 60);
    expect(at(daysAfter(NOW, 5), lastInvoice)).toMatchObject({
      state: 'LAPSED',
      clockBehind: true,
    });
  });

  it('uses the issue date as a witness when no invoice exists yet', () => {
    expect(at(daysAfter(NOW, -1)).clockBehind).toBe(true);
  });

  it('tolerates a few minutes between two honest clocks', () => {
    const lastInvoice = daysAfter(NOW, 1);
    expect(at(new Date(lastInvoice.getTime() - 4 * 60_000), lastInvoice).clockBehind).toBe(false);
    expect(at(new Date(lastInvoice.getTime() - 6 * 60_000), lastInvoice).clockBehind).toBe(true);
  });

  it('reports a server that never had a licence', () => {
    expect(licenseStatus(null, NOW, null)).toEqual({
      state: 'MISSING',
      expiresAt: null,
      graceEndsAt: null,
      clockBehind: false,
    });
  });
});

describe('replacing a licence', () => {
  it('needs a newer version, or a later issue of the same version', () => {
    const newerVersion = { ...license, snapshot: { ...license.snapshot, version: 2 } };
    const reissued = { ...license, issuedAt: daysAfter(NOW, 1) };
    expect(supersedes(newerVersion, reissued)).toBe(true);
    expect(supersedes(reissued, newerVersion)).toBe(false);
    expect(supersedes(reissued, license)).toBe(true);
    expect(supersedes(license, license)).toBe(false);
  });

  it('waits when this clock is far behind the issue date', () => {
    expect(startsLater(license, daysAfter(NOW, -1))).toBe(true);
    expect(startsLater(license, NOW)).toBe(false);
  });
});

it('identifies a key whatever the wrapping of its PEM text', () => {
  const { publicKey } = generateKeyPairSync('ed25519');
  const pem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  expect(keyFingerprint(pem)).toBe(keyFingerprint(pem.replaceAll('\n', '\r\n')));
  const raw = String(publicKey.export({ format: 'jwk' }).x);
  expect(keyFingerprint(raw)).toBe(keyFingerprint(pem));
});
