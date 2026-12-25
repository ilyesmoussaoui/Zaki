import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryCache } from '../../platform/cache/index.js';
import type { Database } from '../../platform/database/index.js';
import { createTestDatabase, type TestDatabase } from '../../testing/index.js';
import {
  createCloudEntitlements,
  createLicenseSigner,
  createLocalEntitlements,
  readOwnLicense,
  type TrustedClock,
} from './index.js';
import { createLocalServer, createOperator, createTenant } from './testing/database.js';
import { daysAfter, NOW } from './testing/fixtures.js';
import { testKey } from './testing/keys.js';

let test: TestDatabase;
let db: Database;
let operator: string;
beforeAll(async () => {
  test = await createTestDatabase();
  db = test.db;
  operator = await createOperator(db);
});
afterAll(() => test?.close());

/** The vendor's side: a customer with one local server. */
async function cloudWithServer() {
  const vendor = testKey();
  const server = testKey();
  const cloud = createCloudEntitlements({
    db,
    cache: createMemoryCache(),
    signer: createLicenseSigner(vendor),
  });
  const tenantId = await createTenant(db, 'ENTERPRISE_SUR_MESURE');
  const nodeId = await createLocalServer(db, tenantId, server.publicKeyPem);
  const publish = (now: Date, status?: 'ACTIVE' | 'SUSPENDED') =>
    db.withPlatform(async (tx) => {
      if (status) await tx.tenant.update({ where: { id: tenantId }, data: { status } });
      return cloud.publishSnapshot(tx, { tenantId, reason: null, now });
    });
  await publish(NOW);
  return {
    vendor,
    server,
    tenantId,
    nodeId,
    publish,
    issue: (now = NOW, days = 30) =>
      db.withPlatform((tx) =>
        cloud.issueLicense(tx, {
          tenantId,
          nodeId,
          expiresAt: daysAfter(now, days),
          graceDays: 14,
          issuedById: operator,
          now,
        }),
      ),
    refresh: (now: Date) =>
      db.withPlatform((tx) => cloud.refreshLicense(tx, { tenantId, nodeId, now })),
    revoke: (licenseId: string, now: Date) =>
      db.withPlatform((tx) =>
        cloud.revokeLicense(tx, { licenseId, reason: 'copied', revokedById: operator, now }),
      ),
  };
}
type Customer = Awaited<ReturnType<typeof cloudWithServer>>;

/** The customer's side. It shares the test database, which holds the same rows it would. */
function localServer(customer: Customer, lastRecordedAt: Date | null = null) {
  const clock = { lastRecordedAt };
  const trustedClock: TrustedClock = { lastRecordedAt: async () => clock.lastRecordedAt };
  const local = createLocalEntitlements({
    db,
    cache: createMemoryCache(),
    node: { tenantId: customer.tenantId, publicKeyPem: customer.server.publicKeyPem },
    trustedClock,
    trustedKeys: [customer.vendor.publicKeyPem],
  });
  return {
    clock,
    install: (token: string, now = NOW) => local.installLicense(token, now),
    current: (now: Date) => local.provider.current(customer.tenantId, now),
    assertClock: (now: Date) => local.provider.assertClock(customer.tenantId, now),
  };
}

describe('the control plane', () => {
  it('signs the current rights and stores what it signed', async () => {
    const customer = await cloudWithServer();
    const { id, token, license } = await customer.issue();
    expect(license.snapshot.modules.payroll_hr).toBe(true);
    const row = await db.withPlatform((tx) =>
      tx.license.findUniqueOrThrow({ where: { id }, include: { signingKey: true } }),
    );
    expect(row).toMatchObject({ token, serial: license.serial, graceDays: 14 });
    expect(row.expiresAt).toEqual(license.expiresAt);
    expect(row.signingKey.publicKeyPem).toBe(customer.vendor.publicKeyPem);
    expect(JSON.stringify(row.signingKey)).not.toContain('PRIVATE');
  });

  it('refuses a van, an unknown server and a date in the past', async () => {
    const customer = await cloudWithServer();
    const van = await createTenant(db, 'GROSSISTE_PRO');
    const vanId = await createLocalServer(db, van, testKey().publicKeyPem, 'VAN_DEVICE');
    const cloud = createCloudEntitlements({
      db,
      cache: createMemoryCache(),
      signer: createLicenseSigner(testKey()),
    });
    const ask = (tenantId: string, nodeId: string) =>
      db.withPlatform((tx) =>
        cloud.issueLicense(tx, {
          tenantId,
          nodeId,
          expiresAt: daysAfter(NOW, 1),
          graceDays: 0,
          issuedById: operator,
          now: NOW,
        }),
      );
    await expect(ask(van, vanId)).rejects.toMatchObject({ code: 'resource.invalid_state' });
    // Another customer's server is as unknown as one that does not exist.
    await expect(ask(van, customer.nodeId)).rejects.toMatchObject({ code: 'resource.not_found' });
    await expect(customer.issue(NOW, 0)).rejects.toMatchObject({ code: 'license.invalid' });
  });

  it('returns the same licence until half of its life, then renews it', async () => {
    const customer = await cloudWithServer();
    const first = await customer.issue(NOW, 30);
    expect((await customer.refresh(daysAfter(NOW, 14))).id).toBe(first.id);
    const renewed = await customer.refresh(daysAfter(NOW, 15));
    expect(renewed.id).not.toBe(first.id);
    expect(renewed.license.expiresAt).toEqual(daysAfter(NOW, 45));
  });

  it('renews at once when the rights have changed', async () => {
    const customer = await cloudWithServer();
    await customer.issue();
    await customer.publish(daysAfter(NOW, 1), 'SUSPENDED');
    const { license } = await customer.refresh(daysAfter(NOW, 1));
    expect(license.snapshot).toMatchObject({ version: 2, lifecycle: 'READ_ONLY' });
  });

  it('never issues the first licence by itself', async () => {
    const customer = await cloudWithServer();
    await expect(customer.refresh(NOW)).rejects.toMatchObject({ code: 'resource.not_found' });
  });

  it('keeps a revoked server read-only through renewals, until someone issues again', async () => {
    const customer = await cloudWithServer();
    const { id } = await customer.issue();
    const { replacement } = await customer.revoke(id, daysAfter(NOW, 1));
    expect(replacement?.license.snapshot.lifecycle).toBe('READ_ONLY');
    expect((await customer.refresh(daysAfter(NOW, 2))).id).toBe(replacement?.id);

    await customer.publish(daysAfter(NOW, 3), 'SUSPENDED');
    await customer.publish(daysAfter(NOW, 3), 'ACTIVE');
    const renewed = await customer.refresh(daysAfter(NOW, 3));
    expect(renewed.license).toMatchObject({ restricted: true, snapshot: { version: 3 } });
    expect(renewed.license.snapshot.lifecycle).toBe('READ_ONLY');

    await customer.issue(daysAfter(NOW, 4));
    const { license } = await customer.refresh(daysAfter(NOW, 5));
    expect(license.snapshot.lifecycle).toBe('ACTIVE');
  });

  it('does not restrict a server by revoking a licence it no longer uses', async () => {
    const customer = await cloudWithServer();
    const old = await customer.issue();
    const inUse = await customer.issue(daysAfter(NOW, 1));
    expect((await customer.revoke(old.id, daysAfter(NOW, 2))).replacement).toBeNull();
    expect((await customer.refresh(daysAfter(NOW, 2))).id).toBe(inUse.id);
    await expect(customer.revoke(old.id, daysAfter(NOW, 2))).rejects.toMatchObject({
      code: 'resource.invalid_state',
    });
  });
});

describe('a local server', () => {
  it('works through grace, then keeps the records readable', async () => {
    const customer = await cloudWithServer();
    const { token } = await customer.issue(NOW, 30);
    const local = localServer(customer);
    expect(await local.install(`${token}\n`)).toMatchObject({ state: 'VALID' });
    const at = async (days: number) => {
      const { lifecycle, license, modules } = await local.current(daysAfter(NOW, days));
      return [lifecycle, license?.state, modules.payroll_hr];
    };
    expect(await at(29)).toEqual(['ACTIVE', 'VALID', true]);
    expect(await at(30)).toEqual(['ACTIVE', 'GRACE', true]);
    expect(await at(44)).toEqual(['READ_ONLY', 'LAPSED', true]);
  });

  it('opens everything for reading, and nothing for writing, without a licence', async () => {
    const local = localServer(await cloudWithServer());
    const snapshot = await local.current(NOW);
    expect(snapshot).toMatchObject({ lifecycle: 'READ_ONLY', license: { state: 'MISSING' } });
    expect(snapshot.modules.scf_accounting).toBe(true);
    expect(snapshot.modules.b2b_order_portal).toBe(false);
  });

  it('refuses a licence made for another server', async () => {
    const [customer, other] = await Promise.all([cloudWithServer(), cloudWithServer()]);
    const { token } = await other.issue();
    await expect(localServer(customer).install(token)).rejects.toMatchObject({
      code: 'license.invalid',
      details: { params: { reason: 'unknown_key' } },
    });
  });

  it('refuses to go back to an older licence, and accepts the current one again', async () => {
    const customer = await cloudWithServer();
    const older = await customer.issue();
    await customer.publish(daysAfter(NOW, 1), 'SUSPENDED');
    const newer = await customer.refresh(daysAfter(NOW, 1));
    const local = localServer(customer);
    const later = daysAfter(NOW, 2);
    await local.install(newer.token, later);
    await local.install(newer.token, later);
    await expect(local.install(older.token, later)).rejects.toMatchObject({
      details: { params: { reason: 'outdated' } },
    });
    expect((await local.current(later)).lifecycle).toBe('READ_ONLY');
  });

  it('refuses to create legal records with a clock behind the last one', async () => {
    const customer = await cloudWithServer();
    const { token } = await customer.issue();
    const local = localServer(customer);
    await local.install(token);
    await expect(local.assertClock(daysAfter(NOW, 1))).resolves.toBeUndefined();
    local.clock.lastRecordedAt = daysAfter(NOW, 10);
    await expect(local.assertClock(daysAfter(NOW, 1))).rejects.toMatchObject({
      code: 'license.clock_rollback',
    });
    await expect(local.assertClock(daysAfter(NOW, 10))).resolves.toBeUndefined();
  });

  it('ignores rights written straight into its database', async () => {
    const customer = await cloudWithServer();
    const { token, license } = await customer.issue();
    const [header, body, signature] = token.split('.');
    const claims = JSON.parse(Buffer.from(body ?? '', 'base64url').toString()) as { exp: number };
    claims.exp += 10 * 365 * 86_400;
    const forged = [header, Buffer.from(JSON.stringify(claims)).toString('base64url'), signature];
    await db.withPlatform(async (tx) => {
      const row = await tx.license.findUniqueOrThrow({ where: { serial: license.serial } });
      await tx.license.create({
        data: {
          ...row,
          id: randomUUID(),
          serial: `${row.serial}-x`,
          token: forged.join('.'),
          issuedAt: daysAfter(NOW, 1),
        },
      });
    });
    expect(readOwnLicense(forged.join('.')).expiresAt.getTime()).toBeGreaterThan(
      license.expiresAt.getTime(),
    );
    const { license: status } = await localServer(customer).current(NOW);
    expect(status?.expiresAt).toBe(license.expiresAt.toISOString());
  });

  it('installs into an empty database', async () => {
    const customer = await cloudWithServer();
    const { token, license } = await customer.issue();
    // A second tenant row stands for the new server: nothing but the tenant exists there.
    const fresh = await createTenant(db, 'ENTERPRISE_SUR_MESURE');
    const signer = createLicenseSigner(customer.vendor);
    const moved = await signer.sign({
      ...license,
      serial: `${license.serial}-fresh`,
      snapshot: { ...license.snapshot, tenantId: fresh, version: 7 },
    });
    expect(moved).not.toBe(token);
    const local = localServer({ ...customer, tenantId: fresh });
    expect(await local.install(moved)).toMatchObject({ state: 'VALID' });
    expect(await local.current(NOW)).toMatchObject({ version: 7, lifecycle: 'ACTIVE' });
  });
});

it('does not start a local server that trusts no key', () => {
  expect(() =>
    createLocalEntitlements({
      db,
      cache: createMemoryCache(),
      node: { tenantId: '', publicKeyPem: '' },
      trustedClock: { lastRecordedAt: async () => null },
    }),
  ).toThrow('trusts no licence key');
});
