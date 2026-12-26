/** Enforces docs/spec/contracts.md section 10. Lower number = lower layer. */
const LAYERS = {
  0: ['company', 'entitlements', 'auth-rbac', 'custom-fields', 'fiscal-dz', 'audit-isca'],
  1: ['catalog-colisage', 'partners'],
  2: ['inventory'],
  3: ['purchasing', 'sales-wholesale'],
  4: ['treasury'],
  5: ['sales-commissions', 'cash-van', 'import-d10', 'payroll-hr', 'order-portal'],
  6: ['scf-accounting', 'reports-exports', 'super-admin', 'node-sync'],
};
const MODULES = 'apps/api/src/modules';

const layerRules = Object.entries(LAYERS).map(([layer, names]) => {
  const forbidden = Object.entries(LAYERS)
    .filter(([other]) => Number(other) >= Number(layer))
    .flatMap(([, others]) => others);
  return {
    name: `layer-${layer}-imports-only-lower-layers`,
    severity: 'error',
    from: { path: `^${MODULES}/(${names.join('|')})/` },
    to: { path: `^${MODULES}/(${forbidden.join('|')})/`, pathNot: `^${MODULES}/$1/` },
  };
});

module.exports = {
  forbidden: [
    ...layerRules,
    {
      name: 'modules-expose-only-index',
      severity: 'error',
      from: { path: `^${MODULES}/([^/]+)/` },
      to: {
        path: `^${MODULES}/[^/]+/.+`,
        pathNot: [`^${MODULES}/$1/`, `^${MODULES}/[^/]+/index\\.ts$`],
      },
    },
    {
      name: 'platform-imports-no-module',
      severity: 'error',
      from: { path: '^apps/api/src/platform/' },
      to: { path: `^${MODULES}/` },
    },
    {
      name: 'packages-import-no-app',
      severity: 'error',
      from: { path: '^packages/' },
      to: { path: '^apps/' },
    },
    {
      name: 'fiscal-engine-stays-pure',
      severity: 'error',
      from: { path: '^packages/fiscal-engine/src' },
      to: {
        dependencyTypes: ['core', 'npm'],
        pathNot: 'node_modules/.*(decimal\\.js|@noble/hashes)',
      },
    },
    {
      name: 'frontends-never-import-api',
      severity: 'error',
      from: { path: '^apps/(web|super-admin|mobile-van|portal)/' },
      to: { path: '^apps/api/|@prisma/client' },
    },
    { name: 'no-circular', severity: 'error', from: {}, to: { circular: true } },
  ],
  options: {
    doNotFollow: { path: 'node_modules' },
    exclude: { path: '(^|/)(dist|generated)/' },
    tsPreCompilationDeps: true,
  },
};
