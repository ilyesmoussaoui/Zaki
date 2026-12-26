import { afterEach, describe, expect, it, vi } from 'vitest';
import { descendantsOf, presetFaults, resolvePreset, type PresetRow } from './preset.js';
import { without } from './without.js';

/** Every module of the catalogue is built today. The next announced one must still be refused. */
const planned = vi.hoisted(() => new Set<string>());
vi.mock('@zaki/contracts', async (original) => ({
  ...(await original<typeof import('@zaki/contracts')>()),
  isPlanned: (key: string) => planned.has(key),
}));

afterEach(() => planned.clear());

const limits = {
  max_users: 3,
  max_warehouses: 1,
  max_cash_vans: 0,
  max_monthly_invoices: 1000,
  max_dossiers: 1,
  storage_mb: 2048,
};
const presets = (): PresetRow[] => [
  { code: 'ESS', parent: null, modules: { wholesale_core: true }, flags: {}, quotas: limits },
  {
    code: 'PRO',
    parent: 'ESS',
    modules: { multi_warehouse: true },
    flags: { enable_check_portfolio: true },
    quotas: { max_users: 10 },
  },
  {
    code: 'VAN',
    parent: 'PRO',
    modules: { cash_van_dsd: true },
    flags: {},
    quotas: { max_users: null },
  },
];

describe('presets', () => {
  it('resolves each value from the nearest preset that sets it', () => {
    const van = resolvePreset('VAN', presets());
    expect(van.modules.multi_warehouse).toEqual({ enabled: true, fromPreset: 'PRO' });
    expect(van.modules.payroll_hr).toEqual({ enabled: false, fromPreset: null });
    expect(van.flags.enable_check_portfolio).toEqual({ enabled: true, fromPreset: 'PRO' });
    expect(van.quotas.max_dossiers).toEqual({ limit: 1, fromPreset: 'ESS' });
  });
  it('keeps an explicit unlimited apart from an inherited limit', () => {
    expect(resolvePreset('VAN', presets()).quotas.max_users).toEqual({
      limit: null,
      fromPreset: 'VAN',
    });
  });
  it('finds the presets a change reaches', () => {
    expect(descendantsOf('PRO', presets())).toEqual(['PRO', 'VAN']);
  });
  it('accepts a sound tree', () => {
    expect(presetFaults('ESS', presets())).toEqual([]);
  });
  it('reports a parent change that breaks a child', () => {
    const all = presets().map((p) => (p.code === 'PRO' ? { ...p, modules: {} } : p));
    expect(presetFaults('PRO', all)).toEqual([
      {
        preset: 'VAN',
        path: 'modules.cash_van_dsd',
        code: 'requires',
        requires: 'multi_warehouse',
      },
    ]);
  });
  it('refuses a planned module, a core module off and a limit nobody sets', () => {
    planned.add('b2b_order_portal');
    const [ess] = presets();
    const quotas = without(limits, 'max_users');
    const broken = { ...ess!, modules: { wholesale_core: false, b2b_order_portal: true }, quotas };
    expect(presetFaults('ESS', [broken]).map((f) => f.code)).toEqual([
      'core_module',
      'module_not_available',
      'requires',
      'limit_required',
    ]);
  });
  it('refuses a preset that inherits from itself', () => {
    const loop: PresetRow[] = [{ code: 'A', parent: 'A', modules: {}, flags: {}, quotas: {} }];
    expect(() => resolvePreset('A', loop)).toThrow(/Broken preset chain/);
  });
});
