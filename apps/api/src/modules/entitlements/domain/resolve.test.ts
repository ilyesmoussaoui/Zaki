import {
  FLAG_KEYS,
  FLAGS,
  MODULE_KEYS,
  MODULES,
  QUOTA_KEYS,
  type ModuleKey,
} from '@zaki/contracts';
import * as fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { daysAfter, inputs, NOW, PRESETS } from '../testing/fixtures.js';
import { configurationBasis, resolve, type ResolutionInputs } from './resolve.js';
import type { Features } from './snapshot.js';

/** Every module of the catalogue is built today. The next announced one must still be refused. */
const planned = vi.hoisted(() => new Set<string>());
vi.mock('@zaki/contracts', async (original) => ({
  ...(await original<typeof import('@zaki/contracts')>()),
  isPlanned: (key: string) => planned.has(key),
}));

afterEach(() => planned.clear());

const on = (features: Features): ModuleKey[] => MODULE_KEYS.filter((key) => features.modules[key]);
const always = { expiresAt: null };

describe('presets', () => {
  it('add modules to what they inherit', () => {
    expect(on(resolve(inputs('GROSSISTE_ESSENTIEL'), NOW).snapshot)).toEqual(['wholesale_core']);
    expect(on(resolve(inputs('GROSSISTE_PRO'), NOW).snapshot)).toEqual([
      'wholesale_core',
      'multi_warehouse',
      'batch_fefo',
      'packaging_deposits',
      'owner_alerts',
    ]);
    expect(on(resolve(inputs('DISTRIBUTEUR_CASHVAN'), NOW).snapshot)).toEqual([
      'wholesale_core',
      'multi_warehouse',
      'batch_fefo',
      'packaging_deposits',
      'cash_van_dsd',
      'sales_commissions',
      'owner_alerts',
    ]);
    expect(on(resolve(inputs('ENTERPRISE_SUR_MESURE'), NOW).snapshot)).toEqual(MODULE_KEYS);
  });

  it('let a child replace a limit, including with "unlimited"', () => {
    expect(resolve(inputs('GROSSISTE_PRO'), NOW).snapshot.quotas.max_users).toBe(10);
    const { snapshot, origins } = resolve(inputs('ENTERPRISE_SUR_MESURE'), NOW);
    expect(snapshot.quotas.max_users).toBeNull();
    expect(origins.quotas.max_users.source).toEqual({
      layer: 'PRESET',
      preset: 'ENTERPRISE_SUR_MESURE',
    });
  });

  it('let a child switch off what its parent switched on', () => {
    const child = { ...PRESETS.GROSSISTE_PRO, modules: { batch_fefo: false } };
    const chain = [PRESETS.GROSSISTE_ESSENTIEL, PRESETS.GROSSISTE_PRO, child];
    const { snapshot } = resolve(inputs('GROSSISTE_PRO', { presets: chain }), NOW);
    expect(snapshot.modules.batch_fefo).toBe(false);
    expect(snapshot.modules.multi_warehouse).toBe(true);
  });
});

describe('overrides', () => {
  it('win over the preset, and INHERIT gives the preset back', () => {
    const off = inputs('GROSSISTE_PRO', { modules: { batch_fefo: { state: 'OFF', ...always } } });
    expect(resolve(off, NOW).snapshot.modules.batch_fefo).toBe(false);
    const back = inputs('GROSSISTE_PRO', {
      modules: { batch_fefo: { state: 'INHERIT', ...always } },
    });
    expect(resolve(back, NOW).origins.modules.batch_fefo).toEqual({
      value: true,
      requested: true,
      source: { layer: 'PRESET', preset: 'GROSSISTE_PRO' },
      blockedBy: null,
    });
  });

  it('keep the difference between a limit of zero and no limit', () => {
    const zero = inputs('GROSSISTE_PRO', { quotas: { max_users: { limit: 0, ...always } } });
    expect(resolve(zero, NOW).snapshot.quotas.max_users).toBe(0);
    const none = inputs('GROSSISTE_PRO', { quotas: { max_users: { limit: null, ...always } } });
    expect(resolve(none, NOW).snapshot.quotas.max_users).toBeNull();
  });

  it('stop at their expiry, to the millisecond', () => {
    const end = daysAfter(NOW, 30);
    const trial = inputs('GROSSISTE_PRO', {
      modules: { cash_van_dsd: { state: 'ON', expiresAt: end } },
    });
    const at = (ms: number) => resolve(trial, new Date(ms)).snapshot.modules.cash_van_dsd;
    expect(at(end.getTime() - 1)).toBe(true);
    expect(at(end.getTime())).toBe(false);
  });
});

describe('dependencies and availability', () => {
  it('never switch a required module on silently', () => {
    const { snapshot, origins } = resolve(
      inputs('GROSSISTE_ESSENTIEL', { modules: { cash_van_dsd: { state: 'ON', ...always } } }),
      NOW,
    );
    expect(on(snapshot)).toEqual(['wholesale_core']);
    expect(origins.modules.cash_van_dsd).toMatchObject({
      value: false,
      requested: true,
      blockedBy: { reason: 'REQUIRES', missing: ['multi_warehouse'] },
    });
  });

  it('take dependants and their flags down with a module', () => {
    const { snapshot, origins } = resolve(
      inputs('DISTRIBUTEUR_CASHVAN', { modules: { multi_warehouse: { state: 'OFF', ...always } } }),
      NOW,
    );
    expect(snapshot.modules.cash_van_dsd).toBe(false);
    expect(snapshot.flags.enable_van_gps_tracking).toBe(false);
    expect(origins.flags.enable_van_gps_tracking.blockedBy).toEqual({
      reason: 'MODULE_OFF',
      module: 'cash_van_dsd',
    });
  });

  it('keep a planned module off whatever anyone asks', () => {
    planned.add('b2b_order_portal');
    const { origins } = resolve(
      inputs('ENTERPRISE_SUR_MESURE', {
        modules: { b2b_order_portal: { state: 'ON', ...always } },
      }),
      NOW,
    );
    expect(origins.modules.b2b_order_portal).toMatchObject({
      value: false,
      blockedBy: { reason: 'PLANNED' },
    });
  });

  it('keep the core on whatever anyone asks', () => {
    const { snapshot } = resolve(
      inputs('GROSSISTE_ESSENTIEL', { modules: { wholesale_core: { state: 'OFF', ...always } } }),
      NOW,
    );
    expect(snapshot.modules.wholesale_core).toBe(true);
  });
});

describe('lifecycle', () => {
  it.each([
    ['PROSPECT', null],
    ['TRIAL', 'ACTIVE'],
    ['ACTIVE', 'ACTIVE'],
    ['PAST_DUE', 'ACTIVE'],
    ['SUSPENDED', 'READ_ONLY'],
    ['ARCHIVED', 'ARCHIVED'],
  ] as const)('%s gives %s', (status, lifecycle) => {
    expect(resolve(inputs('GROSSISTE_PRO', { status }), NOW).snapshot.lifecycle).toBe(lifecycle);
  });
});

describe('schedule', () => {
  it('lists each instant at which something changes, in order', () => {
    const { snapshot } = resolve(
      inputs('GROSSISTE_PRO', {
        modules: { cash_van_dsd: { state: 'ON', expiresAt: daysAfter(NOW, 30) } },
        quotas: { max_cash_vans: { limit: 2, expiresAt: daysAfter(NOW, 10) } },
      }),
      NOW,
    );
    expect(snapshot.schedule.map((step) => step.from)).toEqual([
      daysAfter(NOW, 10),
      daysAfter(NOW, 30),
    ]);
    const [first, second] = snapshot.schedule;
    expect(first?.modules.cash_van_dsd).toBe(true);
    expect(first?.quotas.max_cash_vans).toBe(0);
    expect(second?.modules.cash_van_dsd).toBe(false);
  });

  it('leaves out an expiry that changes nothing', () => {
    const { snapshot } = resolve(
      inputs('GROSSISTE_PRO', {
        modules: { batch_fefo: { state: 'ON', expiresAt: daysAfter(NOW, 5) } },
      }),
      NOW,
    );
    expect(snapshot.schedule).toEqual([]);
  });
});

describe('configurationBasis', () => {
  it('sees an edit that does not change the result', () => {
    const plain = inputs('GROSSISTE_PRO');
    const same = inputs('GROSSISTE_PRO', { modules: { batch_fefo: { state: 'ON', ...always } } });
    expect(resolve(same, NOW).snapshot).toEqual(resolve(plain, NOW).snapshot);
    expect(configurationBasis(same)).not.toBe(configurationBasis(plain));
  });

  it('ignores the order of keys', () => {
    const switchOn = { state: 'ON', ...always } as const;
    const a = inputs('GROSSISTE_PRO', { modules: { import_d10: switchOn, payroll_hr: switchOn } });
    const b = inputs('GROSSISTE_PRO', { modules: { payroll_hr: switchOn, import_d10: switchOn } });
    expect(configurationBasis(a)).toBe(configurationBasis(b));
  });
});

describe('for any configuration', () => {
  const expiresAt = fc.option(
    fc.integer({ min: -20, max: 20 }).map((days) => daysAfter(NOW, days)),
    { nil: null },
  );
  const switches = <K extends string>(keys: readonly K[]) =>
    fc.dictionary(
      fc.constantFrom(...keys),
      fc.record({ state: fc.constantFrom('INHERIT', 'ON', 'OFF' as const), expiresAt }),
    );
  const configuration = fc
    .record({
      preset: fc.constantFrom(...(Object.keys(PRESETS) as (keyof typeof PRESETS)[])),
      modules: switches(MODULE_KEYS),
      flags: switches(FLAG_KEYS),
      quotas: fc.dictionary(
        fc.constantFrom(...QUOTA_KEYS),
        fc.record({ limit: fc.option(fc.nat(), { nil: null }), expiresAt }),
      ),
    })
    .map(({ preset, ...rest }) => inputs(preset, rest as Partial<ResolutionInputs>));

  it('nothing is on without what it needs', () => {
    fc.assert(
      fc.property(configuration, (config) => {
        const { modules, flags } = resolve(config, NOW).snapshot;
        for (const key of MODULE_KEYS.filter((k) => modules[k])) {
          expect(MODULES[key].requires.every((required) => modules[required])).toBe(true);
          expect(MODULES[key].availability).toBe('GA');
        }
        for (const key of FLAG_KEYS.filter((k) => flags[k])) {
          expect(modules[FLAGS[key].module]).toBe(true);
        }
      }),
    );
  });

  it('the schedule says today what resolving on that day will say', () => {
    fc.assert(
      fc.property(configuration, fc.integer({ min: 0, max: 25 }), (config, days) => {
        const later = daysAfter(NOW, days);
        const { snapshot } = resolve(config, NOW);
        const { modules, flags, quotas } =
          snapshot.schedule.filter((step) => step.from <= later).at(-1) ?? snapshot;
        const then = resolve(config, later).snapshot;
        expect({ modules, flags, quotas }).toEqual({
          modules: then.modules,
          flags: then.flags,
          quotas: then.quotas,
        });
      }),
    );
  });
});
