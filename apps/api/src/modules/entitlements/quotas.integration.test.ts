import type { EntitlementSnapshot, QuotaKey } from '@zaki/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../platform/database/index.js';
import { createTestDatabase, type TestDatabase } from '../../testing/index.js';
import {
  consumeQuota,
  effectiveSnapshot,
  quotaUsage,
  reconcileQuota,
  recordQuota,
  releaseQuota,
} from './index.js';
import { createTenant } from './testing/database.js';
import { NOW, published } from './testing/fixtures.js';

let test: TestDatabase;
let db: Database;
beforeAll(async () => {
  test = await createTestDatabase();
  db = test.db;
});
afterAll(() => test?.close());

const TODAY = '2027-01-04';

async function tenantWith(quotas: Partial<Record<QuotaKey, number | null>>) {
  const tenantId = await createTenant(db, 'GROSSISTE_ESSENTIEL');
  const base = effectiveSnapshot(published('GROSSISTE_ESSENTIEL', {}, { tenantId }), NOW);
  const snapshot: EntitlementSnapshot = { ...base, quotas: { ...base.quotas, ...quotas } };
  const request = (key: QuotaKey, amount = 1, fiscalDate = TODAY) => ({
    snapshot,
    key,
    amount,
    fiscalDate,
  });
  const inTx = <T>(work: Parameters<typeof db.withTenant<T>>[1]) =>
    db.withTenant({ tenantId }, work);
  return {
    snapshot,
    request,
    inTx,
    consume: (key: QuotaKey, amount?: number, date?: string) =>
      inTx((tx) => consumeQuota(tx, request(key, amount, date))),
    used: async (key: QuotaKey, fiscalDate = TODAY) =>
      (await inTx((tx) => quotaUsage(tx, { snapshot, fiscalDate }))).find((q) => q.key === key)
        ?.used,
  };
}

describe('consumeQuota', () => {
  it('refuses the item after the last one, with the figures to show', async () => {
    const { consume, used } = await tenantWith({ max_users: 2 });
    await consume('max_users');
    await consume('max_users');
    await expect(consume('max_users')).rejects.toMatchObject({
      code: 'quota.exceeded',
      details: { params: { quota: 'max_users', limit: 2, used: 2 } },
    });
    expect(await used('max_users')).toBe(2);
  });

  it('refuses everything at a limit of zero', async () => {
    const { consume } = await tenantWith({ max_cash_vans: 0 });
    await expect(consume('max_cash_vans')).rejects.toMatchObject({ code: 'quota.exceeded' });
  });

  it('counts without refusing when the quota is unlimited', async () => {
    const { consume, used } = await tenantWith({ max_users: null });
    await consume('max_users', 500);
    expect(await used('max_users')).toBe(500);
  });

  it('gives the last slot to one of 20 simultaneous requests', async () => {
    const { consume, used } = await tenantWith({ max_users: 5 });
    await consume('max_users', 4);
    const results = await Promise.allSettled(
      Array.from({ length: 20 }, () => consume('max_users')),
    );
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    expect(await used('max_users')).toBe(5);
  });

  it('gives the slot back when the transaction fails', async () => {
    const { inTx, request, used } = await tenantWith({ max_users: 1 });
    const failed = inTx(async (tx) => {
      await consumeQuota(tx, request('max_users'));
      throw new Error('later step failed');
    });
    await expect(failed).rejects.toThrow('later step failed');
    expect(await used('max_users')).toBe(0);
  });

  it('leaves the counter alone when a use case handles the refusal and goes on', async () => {
    const { inTx, request, used } = await tenantWith({ max_users: 1 });
    await inTx(async (tx) => {
      await consumeQuota(tx, request('max_users'));
      await consumeQuota(tx, request('max_users')).catch(() => undefined);
    });
    expect(await used('max_users')).toBe(1);
  });

  it('starts a monthly quota again on the first of the month', async () => {
    const { consume, used } = await tenantWith({ max_monthly_invoices: 1 });
    await consume('max_monthly_invoices', 1, '2027-01-31');
    await expect(consume('max_monthly_invoices', 1, '2027-01-31')).rejects.toThrow();
    await consume('max_monthly_invoices', 1, '2027-02-01');
    expect(await used('max_monthly_invoices', '2027-02-01')).toBe(1);
  });

  it('counts storage in bytes against a limit in megabytes', async () => {
    const { consume, used } = await tenantWith({ storage_mb: 1 });
    await consume('storage_mb', 1_048_575);
    expect(await used('storage_mb')).toBe(1);
    await consume('storage_mb', 1);
    await expect(consume('storage_mb', 1)).rejects.toMatchObject({ code: 'quota.exceeded' });
  });

  it('warns from 80 %', async () => {
    const { consume } = await tenantWith({ max_users: 10 });
    expect((await consume('max_users', 7)).isNear).toBe(false);
    expect((await consume('max_users', 1)).isNear).toBe(true);
  });

  it('removes nothing when a limit is lowered below the current use', async () => {
    const { consume, inTx, request, snapshot, used } = await tenantWith({ max_users: 10 });
    await consume('max_users', 8);
    const lowered = { ...snapshot, quotas: { ...snapshot.quotas, max_users: 3 } };
    await expect(
      inTx((tx) => consumeQuota(tx, { ...request('max_users'), snapshot: lowered })),
    ).rejects.toMatchObject({ details: { params: { limit: 3, used: 8 } } });
    expect(await used('max_users')).toBe(8);
  });
});

describe('the other counters', () => {
  it('never refuse an invoice received from a van', async () => {
    const { consume, inTx, request, used } = await tenantWith({ max_monthly_invoices: 1 });
    await consume('max_monthly_invoices');
    await inTx((tx) => recordQuota(tx, request('max_monthly_invoices', 5)));
    expect(await used('max_monthly_invoices')).toBe(6);
    await expect(consume('max_monthly_invoices')).rejects.toMatchObject({ code: 'quota.exceeded' });
  });

  it('give a slot back, never below zero, and never for a monthly quota', async () => {
    const { consume, inTx, request, used } = await tenantWith({ max_users: 1 });
    await consume('max_users');
    await inTx((tx) => releaseQuota(tx, request('max_users', 3)));
    expect(await used('max_users')).toBe(0);
    await consume('max_users');
    await expect(inTx((tx) => releaseQuota(tx, request('max_monthly_invoices')))).rejects.toThrow(
      'cannot be released',
    );
  });

  it('repair a wrong counter without losing a creation under way', async () => {
    const { consume, inTx, request, used } = await tenantWith({ max_users: 10 });
    await consume('max_users', 7);
    let creation: Promise<unknown> = Promise.resolve();
    const result = await inTx((tx) =>
      reconcileQuota(tx, request('max_users'), async () => {
        // Starts while the row is locked, so it must wait and then add itself.
        creation = consume('max_users');
        return 2;
      }),
    );
    await creation;
    expect(result).toEqual({ before: 7, after: 2 });
    expect(await used('max_users')).toBe(3);
  });

  it('refuse a fraction or a negative amount', async () => {
    const { consume } = await tenantWith({ max_users: 10 });
    await expect(consume('max_users', 0.5)).rejects.toThrow('whole items');
    await expect(consume('max_users', -1)).rejects.toThrow('whole items');
  });
});
