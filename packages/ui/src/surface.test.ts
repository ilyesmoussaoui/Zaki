import type { FlagKey, ModuleKey } from '@zaki/contracts';
import { createTranslator, surfaceMessages } from '@zaki/i18n';
import { describe, expect, it } from 'vitest';
import {
  CLIENT_SECTIONS,
  ENTRY_KEYS,
  INVOICE_COLUMNS,
  INVOICE_EXTRAS,
  visibleParts,
  visibleSections,
  type Access,
  type SurfaceSection,
} from './surface.js';
import { makeSnapshot } from './testing/snapshot.js';

const access = (modules: ModuleKey[], flags: FlagKey[] = []): Access => ({
  snapshot: makeSnapshot({ modules, flags }),
  permissions: null,
});
const pagesOf = (given: ReturnType<typeof access>) =>
  visibleSections(given).flatMap((section) => section.pages.map((page) => page.path));

describe('client surface', () => {
  it('leaves nothing of a module that is off: no menu, page, column or key', () => {
    const essentiel = access(['wholesale_core']);
    expect(visibleSections(essentiel).map((section) => section.key)).toEqual([
      'sales',
      'purchases',
      'stock',
      'clients',
      'treasury',
      'fiscal',
      'reports',
    ]);
    expect(pagesOf(essentiel)).not.toContain('/stock/lots');
    expect(pagesOf(essentiel)).not.toContain('/stock/transfers');
    expect(pagesOf(essentiel)).not.toContain('/treasury/checks');
    expect(visibleParts(INVOICE_COLUMNS, essentiel).map((column) => column.key)).not.toContain(
      'column.lot',
    );
    expect(visibleParts(ENTRY_KEYS, essentiel).map((key) => key.combo)).toEqual([
      'F2',
      'F4',
      'F6',
      'F8',
      'F9',
    ]);
    expect(visibleParts(INVOICE_EXTRAS, essentiel)).toEqual([]);
  });

  it('brings a module back whole', () => {
    const withLots = access(['wholesale_core', 'batch_fefo']);
    expect(pagesOf(withLots)).toContain('/stock/lots');
    expect(visibleParts(ENTRY_KEYS, withLots).map((key) => key.combo)).toContain('F7');
  });

  it('keeps compliance pages whatever is switched off', () => {
    expect(visibleSections(access([])).map((section) => section.key)).toEqual(['fiscal']);
  });

  it('gates every optional module somewhere, so none can be sold without a visible effect', () => {
    const gated = new Set(
      [...CLIENT_SECTIONS, ...CLIENT_SECTIONS.flatMap((section) => section.pages)].map(
        (item) => item.module,
      ),
    );
    const optional: ModuleKey[] = [
      'multi_warehouse',
      'batch_fefo',
      'packaging_deposits',
      'cash_van_dsd',
      'sales_commissions',
      'owner_alerts',
      'import_d10',
      'payroll_hr',
      'scf_accounting',
      'b2b_order_portal',
    ];
    for (const key of optional) expect(gated, key).toContain(key);
  });

  it('drops a section when the person may see none of its pages', () => {
    const sections: SurfaceSection[] = [
      {
        key: 'x',
        label: 'nav.sales',
        pages: [{ key: 'y', path: '/x/y', label: 'nav.sales', permission: ['auth.user.read'] }],
      },
    ];
    const { snapshot } = access([]);
    expect(visibleSections({ snapshot, permissions: new Set() }, sections)).toEqual([]);
    expect(
      visibleSections({ snapshot, permissions: new Set(['auth.user.read'] as const) }, sections),
    ).toHaveLength(1);
  });

  it('asks for a right on every page, so no menu entry leads to a refusal', () => {
    const open = CLIENT_SECTIONS.flatMap((section) =>
      section.pages.filter((page) => !page.permission && !section.permission),
    );
    // The published rates have no owner: anyone signed in may read them.
    expect(open.map((page) => page.path)).toEqual(['/fiscal/rates']);
  });

  it('has a French and an Arabic name for every entry', () => {
    const labels = [
      ...CLIENT_SECTIONS.flatMap((section) => [
        section.label,
        ...section.pages.map((page) => page.label),
      ]),
      ...[...INVOICE_COLUMNS, ...INVOICE_EXTRAS, ...ENTRY_KEYS].map((item) => item.label),
    ];
    for (const locale of ['fr', 'ar'] as const) {
      const t = createTranslator(surfaceMessages, locale);
      for (const label of labels) expect(() => t(label), label).not.toThrow();
    }
  });
});
