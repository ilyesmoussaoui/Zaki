import { entitlementSnapshot, type LicenseStatus } from '@zaki/contracts';
import { describe, expect, it } from 'vitest';
import { daysAfter, NOW, published } from '../testing/fixtures.js';
import {
  contentHash,
  diffSnapshots,
  effectiveSnapshot,
  fromStored,
  fromStoredSchedule,
  toStored,
  toStoredSchedule,
} from './snapshot.js';

const vanTrial = published('GROSSISTE_PRO', {
  modules: { cash_van_dsd: { state: 'ON', expiresAt: daysAfter(NOW, 30) } },
});
const license = (state: LicenseStatus['state'], clockBehind = false): LicenseStatus => ({
  state,
  expiresAt: null,
  graceEndsAt: null,
  clockBehind,
});

describe('effectiveSnapshot', () => {
  it('has the shape every guard and screen expects', () => {
    const snapshot = effectiveSnapshot(vanTrial, NOW, license('GRACE'));
    expect(entitlementSnapshot.parse(snapshot)).toEqual(snapshot);
  });

  it('ends a trial at its instant and gives clients a new revision', () => {
    const before = effectiveSnapshot(vanTrial, new Date(daysAfter(NOW, 30).getTime() - 1));
    const after = effectiveSnapshot(vanTrial, daysAfter(NOW, 30));
    expect(before.modules.cash_van_dsd).toBe(true);
    expect(after.modules.cash_van_dsd).toBe(false);
    expect([before.revision, after.revision]).toEqual(['1', '1.1']);
  });

  it('makes a server with a lapsed or missing licence read-only', () => {
    expect(effectiveSnapshot(vanTrial, NOW, license('VALID')).lifecycle).toBe('ACTIVE');
    expect(effectiveSnapshot(vanTrial, NOW, license('GRACE')).lifecycle).toBe('ACTIVE');
    expect(effectiveSnapshot(vanTrial, NOW, license('LAPSED')).lifecycle).toBe('READ_ONLY');
    expect(effectiveSnapshot(vanTrial, NOW, license('MISSING')).lifecycle).toBe('READ_ONLY');
  });

  it('never gives an archived tenant more rights because its licence lapsed', () => {
    const archived = published('GROSSISTE_PRO', { status: 'ARCHIVED' });
    expect(effectiveSnapshot(archived, NOW, license('LAPSED')).lifecycle).toBe('ARCHIVED');
  });

  it('gives a new revision for every state a screen must react to', () => {
    const revisions = [
      license('VALID'),
      license('GRACE'),
      license('LAPSED'),
      license('VALID', true),
    ].map((status) => effectiveSnapshot(vanTrial, NOW, status).revision);
    expect(new Set(revisions).size).toBe(revisions.length);
  });
});

describe('stored form', () => {
  it('survives a round trip', () => {
    const stored: unknown = JSON.parse(JSON.stringify(toStored(vanTrial)));
    expect(fromStored(stored as ReturnType<typeof toStored>)).toEqual(effectiveFeatures(vanTrial));
    expect(fromStoredSchedule(toStoredSchedule(vanTrial.schedule))).toEqual(vanTrial.schedule);
  });

  it('reads what another release wrote', () => {
    const features = fromStored({
      modules: { wholesale_core: true, module_of_2031: true },
      flags: { flag_of_2031: true },
      quotas: { max_users: 4, quota_of_2031: 1 },
    });
    expect(features.modules).not.toHaveProperty('module_of_2031');
    expect(features.modules.batch_fefo).toBe(false);
    expect(features.flags.allow_negative_stock).toBe(false);
    expect(features.quotas.max_users).toBe(4);
    expect(features.quotas.max_dossiers).toBeNull();
  });

  it('does not take a key from the prototype', () => {
    const modules = JSON.parse('{"__proto__": {"payroll_hr": true}}') as Record<string, boolean>;
    expect(fromStored({ modules, flags: {}, quotas: {} }).modules.payroll_hr).toBe(false);
  });

  it('hashes content, not key order', () => {
    const reordered = {
      ...vanTrial,
      flags: Object.fromEntries(Object.entries(vanTrial.flags).reverse()) as typeof vanTrial.flags,
    };
    expect(contentHash(reordered)).toBe(contentHash(vanTrial));
    expect(contentHash({ ...vanTrial, lifecycle: 'READ_ONLY' })).not.toBe(contentHash(vanTrial));
    expect(contentHash({ ...vanTrial, schedule: [] })).not.toBe(contentHash(vanTrial));
  });
});

describe('diffSnapshots', () => {
  it('lists what a downgrade removes, dependants and flags included', () => {
    const diff = diffSnapshots(published('DISTRIBUTEUR_CASHVAN'), published('GROSSISTE_ESSENTIEL'));
    expect(diff.modules.added).toEqual([]);
    expect(diff.modules.removed).toEqual([
      'multi_warehouse',
      'batch_fefo',
      'packaging_deposits',
      'cash_van_dsd',
      'sales_commissions',
      'owner_alerts',
    ]);
    expect(diff.flags.removed).toEqual([
      'enable_check_portfolio',
      'block_expired_batches',
      'enable_van_gps_tracking',
    ]);
    expect(diff.quotas).toContainEqual({ key: 'max_users', from: 25, to: 3 });
  });

  it('treats a first snapshot as all new', () => {
    expect(diffSnapshots(null, published('GROSSISTE_ESSENTIEL'))).toEqual({
      modules: { added: ['wholesale_core'], removed: [] },
      flags: { added: ['enable_promo_free_units'], removed: [] },
      quotas: [],
    });
  });
});

function effectiveFeatures({ modules, flags, quotas }: typeof vanTrial) {
  return { modules, flags, quotas };
}
