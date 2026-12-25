import { randomUUID } from 'node:crypto';
import {
  FLAG_KEYS,
  FLAGS,
  MODULE_KEYS,
  MODULES,
  QUOTA_KEYS,
  QUOTAS,
  type ModuleKey,
  type PresetCode,
} from '@zaki/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryCache } from '../../platform/cache/index.js';
import type { Database, PlatformTx } from '../../platform/database/index.js';
import { createTestDatabase, type TestDatabase } from '../../testing/index.js';
import { signalChannel } from '../../platform/http/index.js';
import {
  createCloudEntitlements,
  createLicenseSigner,
  diffSnapshots,
  loadResolutionInputs,
  type PreflightCheck,
} from './index.js';
import { createOperator, createTenant } from './testing/database.js';
import { CHAIN, daysAfter, NOW, PRESETS } from './testing/fixtures.js';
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

function setup(preflightChecks: PreflightCheck[] = []) {
  const cache = createMemoryCache();
  const cloud = createCloudEntitlements({
    db,
    cache,
    signer: createLicenseSigner(testKey()),
    preflightChecks,
  });
  const publish = (tenantId: string, now = NOW, change?: (tx: PlatformTx) => Promise<unknown>) =>
    db.withPlatform(async (tx) => {
      await change?.(tx);
      return cloud.publishSnapshot(tx, { tenantId, reason: 'test', now });
    });
  return { cache, cloud, publish };
}

const override = (
  tenantId: string,
  moduleKey: ModuleKey,
  state: 'INHERIT' | 'ON' | 'OFF',
  expiresAt: Date | null = null,
) => {
  const values = { state, expiresAt, setById: operator };
  return (tx: PlatformTx) =>
    tx.tenantModuleOverride.upsert({
      where: { tenantId_moduleKey: { tenantId, moduleKey } },
      create: { tenantId, moduleKey, ...values },
      update: values,
    });
};

describe('the database and the code agree on', () => {
  it('modules, their requirements, flags and quotas', async () => {
    await db.withPlatform(async (tx) => {
      const modules = await tx.module.findMany({ include: { moduleDependenciesAsModule: true } });
      expect(
        Object.fromEntries(
          modules.map((row) => [
            row.key,
            {
              requires: row.moduleDependenciesAsModule.map((edge) => edge.requiresKey),
              availability: row.availability,
              core: row.isCore,
            },
          ]),
        ),
      ).toEqual(
        Object.fromEntries(
          MODULE_KEYS.map((key) => [
            key,
            {
              requires: [...MODULES[key].requires],
              availability: MODULES[key].availability,
              core: 'core' in MODULES[key],
            },
          ]),
        ),
      );
      const flags = await tx.microFlag.findMany();
      expect(
        Object.fromEntries(
          flags.map((row) => [row.key, { module: row.moduleKey, default: row.defaultEnabled }]),
        ),
      ).toEqual(Object.fromEntries(FLAG_KEYS.map((key) => [key, FLAGS[key]])));
      const quotas = await tx.quotaDefinition.findMany();
      expect(
        Object.fromEntries(quotas.map((row) => [row.key, { monthly: row.isMonthly }])),
      ).toEqual(Object.fromEntries(QUOTA_KEYS.map((key) => [key, QUOTAS[key]])));
      expect(quotas.every((row) => row.defaultLimit === null)).toBe(true);
    });
  });

  it.each(Object.keys(PRESETS) as PresetCode[])('the preset %s and its parents', async (code) => {
    const tenantId = await createTenant(db, code);
    const inputs = await db.withPlatform((tx) => loadResolutionInputs(tx, tenantId));
    const depth = CHAIN.findIndex((layer) => layer.code === code);
    expect(inputs).toEqual({
      status: 'ACTIVE',
      presets: CHAIN.slice(0, depth + 1),
      modules: {},
      flags: {},
      quotas: {},
    });
  });
});

describe('publishSnapshot', () => {
  it('stores a version for each real change, and none otherwise', async () => {
    const { publish } = setup();
    const tenantId = await createTenant(db, 'GROSSISTE_PRO');
    const first = await publish(tenantId);
    expect([first.snapshot.version, first.changed]).toEqual([1, true]);
    const same = await publish(tenantId, daysAfter(NOW, 1));
    expect([same.snapshot.version, same.changed]).toEqual([1, false]);
    const second = await publish(tenantId, NOW, override(tenantId, 'batch_fefo', 'OFF'));
    expect([second.snapshot.version, second.changed]).toEqual([2, true]);
    expect(second.snapshot.modules.batch_fefo).toBe(false);
  });

  it('gives consecutive versions to operators who act at the same time', async () => {
    const { publish } = setup();
    const tenantId = await createTenant(db, 'ENTERPRISE_SUR_MESURE');
    const modules = MODULE_KEYS.filter(
      (key) => key !== 'wholesale_core' && MODULES[key].availability === 'GA',
    );
    await Promise.all(modules.map((key) => publish(tenantId, NOW, override(tenantId, key, 'OFF'))));
    const last = await publish(tenantId);
    expect(MODULE_KEYS.filter((key) => last.snapshot.modules[key])).toEqual(['wholesale_core']);
    const rows = await db.withPlatform((tx) =>
      tx.entitlementSnapshot.findMany({ where: { tenantId }, orderBy: { version: 'asc' } }),
    );
    expect(rows.map((row) => row.version)).toEqual(rows.map((_, index) => index + 1));
  });

  it('refuses a prospect, a tenant without a preset and an unknown tenant', async () => {
    const { publish } = setup();
    const prospect = await createTenant(db, 'GROSSISTE_PRO', 'PROSPECT');
    await expect(publish(prospect)).rejects.toMatchObject({
      code: 'resource.invalid_state',
      details: { params: { reason: 'tenant_is_prospect' } },
    });
    await expect(publish(await createTenant(db, null))).rejects.toMatchObject({
      details: { params: { reason: 'preset_required' } },
    });
    await expect(publish(randomUUID())).rejects.toMatchObject({ code: 'resource.not_found' });
  });
});

describe('the cloud provider', () => {
  it('applies a switch in every process at once, and tells open screens', async () => {
    const { cache, cloud, publish } = setup();
    const second = createCloudEntitlements({ db, cache, signer: createLicenseSigner(testKey()) });
    await Promise.all([cloud.module.start?.(), second.module.start?.()]);
    const tenantId = await createTenant(db, 'GROSSISTE_PRO');
    await publish(tenantId);
    const seen = () =>
      Promise.all(
        [cloud, second].map(async ({ provider }) => {
          const { modules, revision } = await provider.current(tenantId, NOW);
          return [modules.batch_fefo, revision];
        }),
      );
    expect(await seen()).toEqual([
      [true, '1'],
      [true, '1'],
    ]);

    const signals: string[] = [];
    await cache.subscribe(signalChannel(tenantId), (message) => signals.push(message));
    const { announce } = await publish(tenantId, NOW, override(tenantId, 'batch_fefo', 'OFF'));
    await announce();
    expect(await seen()).toEqual([
      [false, '2'],
      [false, '2'],
    ]);
    expect(signals).toEqual(['entitlements']);
    await Promise.all([cloud.module.stop?.(), second.module.stop?.()]);
  });

  it('makes a suspended tenant read-only and reactivates it', async () => {
    const { cloud, publish } = setup();
    await cloud.module.start?.();
    const tenantId = await createTenant(db, 'GROSSISTE_PRO');
    const lifecycle = async (status: 'ACTIVE' | 'SUSPENDED') => {
      const { announce } = await publish(tenantId, NOW, (tx) =>
        tx.tenant.update({ where: { id: tenantId }, data: { status } }),
      );
      await announce();
      return (await cloud.provider.current(tenantId, NOW)).lifecycle;
    };
    expect(await lifecycle('SUSPENDED')).toBe('READ_ONLY');
    expect(await lifecycle('ACTIVE')).toBe('ACTIVE');
    await cloud.module.stop?.();
  });

  it('ends a trial on time, then records it once', async () => {
    const { cloud, publish } = setup();
    const tenantId = await createTenant(db, 'GROSSISTE_PRO');
    const end = daysAfter(NOW, 30);
    await publish(tenantId, NOW, override(tenantId, 'cash_van_dsd', 'ON', end));
    const vans = async (now: Date) =>
      (await cloud.provider.current(tenantId, now)).modules.cash_van_dsd;
    expect(await vans(new Date(end.getTime() - 1))).toBe(true);
    // Nobody has published anything: the schedule alone switches it off.
    expect(await vans(end)).toBe(false);

    expect(await cloud.endTrials(end)).toContain(tenantId);
    expect(await cloud.endTrials(end)).not.toContain(tenantId);
    const latest = await publish(tenantId, end);
    expect([latest.snapshot.version, latest.changed]).toEqual([2, false]);
    expect(latest.snapshot.schedule).toEqual([]);
  });

  it('shows one tenant nothing of another', async () => {
    const { cloud, publish } = setup();
    const [small, large] = await Promise.all([
      createTenant(db, 'GROSSISTE_ESSENTIEL'),
      createTenant(db, 'ENTERPRISE_SUR_MESURE'),
    ]);
    await Promise.all([publish(small), publish(large)]);
    expect((await cloud.provider.current(small, NOW)).modules.payroll_hr).toBe(false);
    const rows = await db.withTenant({ tenantId: small }, (tx) =>
      tx.entitlementSnapshot.findMany(),
    );
    expect(rows.map((row) => row.tenantId)).toEqual([small]);
  });

  it('cannot be changed by the tenant role', async () => {
    const { publish } = setup();
    const tenantId = await createTenant(db, 'GROSSISTE_ESSENTIEL');
    await publish(tenantId);
    await expect(
      db.withTenant({ tenantId }, (tx) =>
        tx.entitlementSnapshot.updateMany({ data: { modules: { payroll_hr: true } } }),
      ),
    ).rejects.toThrow(/permission denied/);
  });
});

describe('runPreflight', () => {
  it('asks the owner of each feature that would disappear, dependants included', async () => {
    const asked: string[] = [];
    const check = (module: ModuleKey, blockers: { code: string; count: number }[]) => ({
      module,
      run: async (_tx: PlatformTx, tenantId: string) => {
        asked.push(`${module}:${tenantId}`);
        return { blockers, warnings: [{ code: `preflight.${module}.note`, count: 1 }] };
      },
    });
    const { cloud, publish } = setup([
      check('cash_van_dsd', [{ code: 'preflight.cash_van_dsd.open_tour', count: 2 }]),
      check('payroll_hr', []),
    ]);
    const tenantId = await createTenant(db, 'DISTRIBUTEUR_CASHVAN');
    const before = await publish(tenantId);
    const after = await publish(tenantId, NOW, override(tenantId, 'multi_warehouse', 'OFF'));
    const { modules, flags } = diffSnapshots(before.snapshot, after.snapshot);
    const result = await db.withPlatform(async (tx) => {
      await db.setTenant(tx, tenantId);
      return cloud.runPreflight(tx, {
        tenantId,
        turnedOff: { modules: modules.removed, flags: flags.removed },
      });
    });
    expect(asked).toEqual([`cash_van_dsd:${tenantId}`]);
    expect(result.blockers).toEqual([
      { module: 'cash_van_dsd', code: 'preflight.cash_van_dsd.open_tour', count: 2 },
    ]);
    // No check is registered for multi_warehouse, and the operator is told so.
    expect(result.warnings).toContainEqual({
      module: 'multi_warehouse',
      code: 'preflight.not_checked',
      count: 0,
    });
  });
});
