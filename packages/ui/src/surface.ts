import { isOpen, type EntitlementSnapshot, type Gate, type PermissionKey } from '@zaki/contracts';
import type { SurfaceKey } from '@zaki/i18n';
import type { Paper } from './text.js';

/**
 * What the client ERP shows, declared once. The ERP builds its menus, pages, grid columns and
 * F-keys from this list, and the vendor console draws its preview from the same list, so the
 * preview cannot promise something the client will not see.
 */
export interface SurfaceGate extends Gate {
  /** Any one of these is enough. */
  readonly permission?: readonly PermissionKey[];
}

export interface Access {
  readonly snapshot: EntitlementSnapshot;
  /** `null` means nobody in particular: the vendor preview shows what the company bought. */
  readonly permissions: ReadonlySet<PermissionKey> | null;
}

/** The company bought it and this person may use it. Same `isOpen` rule as the API guards. */
export const allows = (gate: SurfaceGate, { snapshot, permissions }: Access): boolean =>
  isOpen(gate, snapshot) &&
  (gate.permission === undefined ||
    permissions === null ||
    gate.permission.some((key) => permissions.has(key)));

export interface SurfacePage extends SurfaceGate {
  key: string;
  path: string;
  label: SurfaceKey;
  paper?: Paper;
  /** The build phase that delivers the screen. Absent once the screen exists. */
  phase?: 2 | 3 | 4 | 5;
}
export interface SurfaceSection extends SurfaceGate {
  key: string;
  label: SurfaceKey;
  pages: readonly SurfacePage[];
}

const section = (
  key: string,
  gate: SurfaceGate,
  /** For every page without its own. Null: the area is built. */
  phase: 2 | 3 | 4 | 5 | null,
  pages: readonly (SurfaceGate & { key: string; paper?: Paper; phase?: 2 | 3 | 4 | 5 })[],
): SurfaceSection => ({
  ...gate,
  key,
  label: `nav.${key}` as SurfaceKey,
  pages: pages.map((page) => ({
    ...(phase === null ? {} : { phase }),
    ...page,
    path: `/${key}/${page.key}`,
    label: `page.${key}.${page.key}` as SurfaceKey,
  })),
});

export const CLIENT_SECTIONS: readonly SurfaceSection[] = [
  section('sales', { module: 'wholesale_core' }, null, [
    { key: 'quotes', paper: 'devis' },
    { key: 'orders', paper: 'bc' },
    { key: 'deliveries', paper: 'bl' },
    { key: 'invoices', paper: 'facture' },
    { key: 'credit-notes', paper: 'avoir' },
    { key: 'reps', permission: ['sales.rep.read'] },
    {
      key: 'commissions',
      module: 'sales_commissions',
      permission: ['commissions.statement.read', 'commissions.own.read'],
    },
  ]),
  section('purchases', { module: 'wholesale_core' }, null, [
    { key: 'orders' },
    { key: 'receipts' },
    { key: 'invoices' },
    { key: 'suppliers' },
  ]),
  section('stock', { module: 'wholesale_core' }, null, [
    { key: 'products' },
    { key: 'price-lists' },
    { key: 'levels' },
    { key: 'counts' },
    { key: 'transfers', paper: 'transfert', module: 'multi_warehouse' },
    { key: 'warehouses', module: 'multi_warehouse' },
    { key: 'lots', module: 'batch_fefo', phase: 4 },
    { key: 'deposits', module: 'packaging_deposits', phase: 4 },
  ]),
  section('clients', { module: 'wholesale_core' }, null, [
    { key: 'directory' },
    { key: 'statements' },
    { key: 'verifications' },
  ]),
  section('treasury', { module: 'wholesale_core' }, null, [
    { key: 'cashboxes' },
    { key: 'payments' },
    { key: 'checks', flag: 'enable_check_portfolio' },
    { key: 'expenses' },
    { key: 'closings' },
  ]),
  section('tours', { module: 'cash_van_dsd' }, null, [
    { key: 'today' },
    { key: 'loadings' },
    { key: 'reconciliations' },
    { key: 'vans' },
  ]),
  section('import', { module: 'import_d10', permission: ['imports.file.read'] }, null, [
    { key: 'files' },
    { key: 'landed-costs' },
  ]),
  section('payroll', { module: 'payroll_hr' }, null, [
    { key: 'payslips', permission: ['payroll.salary.read'] },
    { key: 'employees', permission: ['payroll.employee.read'] },
    { key: 'attendance', permission: ['payroll.attendance.read'] },
    { key: 'leave', permission: ['payroll.attendance.read'] },
    { key: 'rubriques', permission: ['payroll.rubrique.read'] },
    { key: 'declarations', permission: ['payroll.declaration.read'] },
    { key: 'rules', permission: ['payroll.attendance.read'] },
  ]),
  section('accounting', { module: 'scf_accounting', permission: ['accounting.entry.read'] }, null, [
    { key: 'journals' },
    { key: 'ledger' },
    { key: 'trial-balance' },
    { key: 'lettering' },
    { key: 'statements' },
    { key: 'periods' },
    { key: 'chart' },
    {
      key: 'portal',
      flag: 'enable_accountant_portal',
      permission: ['accounting.portal.read'],
    },
  ]),
  // Compliance has no switch: these two sections are never gated by a module.
  section('fiscal', {}, null, [
    { key: 'g50', permission: ['fiscal.declaration.read'] },
    { key: 'etat-104', permission: ['fiscal.declaration.read'] },
    { key: 'statements', permission: ['fiscal.declaration.read'] },
    { key: 'rates' },
    { key: 'integrity', permission: ['audit.chain.read'] },
    { key: 'dgi-export', permission: ['audit.pack.export'] },
  ]),
  section('reports', { module: 'wholesale_core' }, null, [
    { key: 'sales', permission: ['reports.sales.read'] },
    { key: 'margins', permission: ['inventory.cost.read'] },
  ]),
  section('owner', { module: 'owner_alerts' }, null, [
    { key: 'dashboard', permission: ['owner.dashboard.read'] },
    { key: 'alerts', permission: ['owner.alert.read', 'owner.alert.manage'] },
  ]),
];

/** The customer's own fields, on every form that has some. */
export const CUSTOM_FIELDS: SurfaceGate = {
  module: 'wholesale_core',
  flag: 'enable_custom_fields',
};

/** Behind the user's own name in the header, not in the menu of the company's work. */
export const SETTINGS_SECTION: SurfaceSection = {
  key: 'settings',
  label: 'nav.settings',
  pages: (
    [
      { key: 'account' },
      { key: 'company', permission: ['company.dossier.read'] },
      { key: 'workstation' },
      { key: 'users', permission: ['auth.user.read'] },
      { key: 'roles', permission: ['auth.role.read'] },
      { key: 'fields', ...CUSTOM_FIELDS, permission: ['custom_fields.field.manage'] },
      {
        key: 'templates',
        module: 'wholesale_core',
        flag: 'enable_custom_print_templates',
        permission: ['printing.template.manage'],
      },
    ] satisfies (SurfaceGate & { key: string })[]
  ).map((page) => ({
    ...page,
    path: `/settings/${page.key}`,
    label: `page.settings.${page.key}` as SurfaceKey,
  })),
};

/** Sections with at least one visible page. An emptied section leaves with its pages. */
export function visibleSections(
  access: Access,
  sections: readonly SurfaceSection[] = CLIENT_SECTIONS,
): SurfaceSection[] {
  return sections
    .filter((item) => allows(item, access))
    .map((item) => ({ ...item, pages: item.pages.filter((page) => allows(page, access)) }))
    .filter((item) => item.pages.length > 0);
}

interface SurfacePart extends SurfaceGate {
  key: string;
  label: SurfaceKey;
}
const part = (label: SurfaceKey, gate: SurfaceGate = {}): SurfacePart => ({
  key: label,
  label,
  ...gate,
});

/** Columns of the sales grid, in order. */
export const INVOICE_COLUMNS: readonly SurfacePart[] = [
  part('column.reference'),
  part('column.name'),
  part('column.lot', { module: 'batch_fefo' }),
  part('column.warehouse', { module: 'multi_warehouse' }),
  part('column.unit'),
  part('column.quantity'),
  part('column.price'),
  part('column.vat'),
  part('column.amount'),
];

export const INVOICE_EXTRAS: readonly SurfacePart[] = [
  part('extra.deposits', { module: 'packaging_deposits' }),
  part('extra.checks', { flag: 'enable_check_portfolio' }),
  part('extra.freeUnits', { flag: 'enable_promo_free_units' }),
  part('extra.commission', { module: 'sales_commissions' }),
];

export const ENTRY_KEYS: readonly (SurfacePart & { combo: string })[] = [
  { combo: 'F2', ...part('key.product') },
  { combo: 'F4', ...part('key.client') },
  { combo: 'F6', ...part('key.unit') },
  { combo: 'F7', ...part('key.lot', { module: 'batch_fefo' }) },
  { combo: 'F8', ...part('key.discount') },
  { combo: 'F9', ...part('key.validate') },
];

export const visibleParts = <Part extends SurfaceGate>(
  parts: readonly Part[],
  access: Access,
): Part[] => parts.filter((item) => allows(item, access));
