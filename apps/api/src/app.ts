import {
  consumeQuota,
  createEntitlements,
  recordQuota,
  releaseQuota,
  type QuotaRequest,
} from './modules/entitlements/index.js';
import { createAuth, type Auth, type UserQuotaPort } from './modules/auth-rbac/index.js';
import { createSuperAdmin, impersonationPort } from './modules/super-admin/index.js';
import { createCatalog, provisionCatalog, tvaRatesFrom } from './modules/catalog-colisage/index.js';
import { createInventory, provisionInventory } from './modules/inventory/index.js';
import { cashVanPreflight, createCashVan } from './modules/cash-van/index.js';
import { createPartners } from './modules/partners/index.js';
import {
  clientDirectory,
  clientTerms,
  createSales,
  createSalesSettlement,
  createVanSales,
  sales,
  salesDocumentSerializer,
  salesPrintSources,
  uninvoicedDeliveries,
  type SalesDeps,
} from './modules/sales-wholesale/index.js';
import {
  checkPortfolioPreflight,
  createTreasury,
  openCashDaysProbe,
} from './modules/treasury/index.js';
import {
  createAuditIsca,
  type AuditIsca,
  type ChainSerializer,
} from './modules/audit-isca/index.js';
import {
  createFiscalDz,
  fiscalDz,
  g50Serializer,
  rulesetDefects,
  type DeclarationProbe,
} from './modules/fiscal-dz/index.js';
import {
  createPayrollHr,
  payrollPreflight,
  payrollRunSerializer,
} from './modules/payroll-hr/index.js';
import { companyPrintSource, createCompany } from './modules/company/index.js';
import { createCustomFields } from './modules/custom-fields/index.js';
import { createPdfRenderer } from '@zaki/print/node';
import { createFiles, diskStore, type Files } from './platform/storage/index.js';
import type {
  ApiModule,
  DossierContext,
  SessionReader,
  SnapshotProvider,
  TenantContext,
} from './platform/kernel/index.js';
import type { Runtime } from './runtime.js';

export interface App {
  readonly modules: readonly ApiModule[];
  readonly sessions: SessionReader;
  readonly snapshots: SnapshotProvider;
  readonly auth: Auth;
  readonly files: Files;
  readonly auditIsca: AuditIsca;
}

/** The one place where modules meet. Nothing connects before `start`. */
export function createApp({ config, db, cache }: Omit<Runtime, 'log'>): App {
  if (config.role === 'local') {
    // Rights come from a licence bound to the server's own key, which registration creates.
    throw new Error('ZAKI_ROLE=local is not available yet: see SPEC.md, section 19, Phase 5');
  }
  const entitlements = createEntitlements({
    config,
    db,
    cache,
    preflightChecks: [payrollPreflight, checkPortfolioPreflight, cashVanPreflight],
  });
  if (!entitlements.cloud) throw new Error('The cloud resolves rights itself');
  const seat = (ctx: TenantContext): QuotaRequest => ({
    snapshot: ctx.entitlements,
    key: 'max_users',
    fiscalDate: ctx.fiscalDate,
  });
  const quota: UserQuotaPort = {
    take: async (tx, ctx) => void (await consumeQuota(tx, seat(ctx))),
    release: async (tx, ctx) => void (await releaseQuota(tx, seat(ctx))),
  };
  const auth = createAuth({
    config,
    db,
    cache,
    snapshots: entitlements.snapshots,
    quota,
    impersonation: impersonationPort({ db }),
  });
  const superAdmin = createSuperAdmin({
    config,
    db,
    cache,
    entitlements: entitlements.cloud,
    auth,
    provisionCompany: async (tx, company) => {
      await provisionCatalog(tx, company);
      await provisionInventory(tx, company);
    },
  });
  const storage = createFiles({
    db,
    store: diskStore(config.storagePath),
    takeSpace: async (tx, ctx, amount) =>
      void (await consumeQuota(tx, {
        snapshot: ctx.entitlements,
        key: 'storage_mb',
        fiscalDate: ctx.fiscalDate,
        amount,
      })),
  });
  const { files } = storage;
  if (!config.cloudNode) throw new Error('The cloud needs its node key');
  /** Each module that validates records adds the function that rebuilds them from its rows. */
  const serializers: ChainSerializer[] = [g50Serializer];
  const auditIsca = createAuditIsca({
    db,
    own: { kind: 'CLOUD' },
    sealKey: config.cloudNode.privateKey,
    serializers,
    rulesetDefects,
    tenants: () =>
      db.withPlatform(async (tx) =>
        (await tx.tenant.findMany({ select: { id: true }, orderBy: { id: 'asc' } })).map(
          (row) => row.id,
        ),
      ),
    clock: () => new Date(),
  });
  const audit = auditIsca.calls;
  const partners = createPartners({ CUSTOMER: createSalesSettlement(fiscalDz) });
  const stock = createInventory({ db, audit, fiscal: fiscalDz });
  const products = createCatalog({
    db,
    stock: stock.stock,
    clients: clientTerms,
    tva: tvaRatesFrom(fiscalDz),
  });
  const treasury = createTreasury({
    db,
    partners,
    fiscalDz,
    auditIsca: audit,
    sales,
    // Until purchasing joins there is no supplier invoice, so none has an avoir or a number.
    purchases: { avoirsOf: async () => [], references: async () => new Map() },
  });
  const invoice = (ctx: DossierContext, fiscalDate: string): QuotaRequest => ({
    snapshot: ctx.entitlements,
    key: 'max_monthly_invoices',
    fiscalDate,
  });
  const salesDeps: SalesDeps = {
    db,
    partners,
    catalog: products.catalog,
    inventory: stock.inventory,
    fiscal: fiscalDz,
    audit,
    quota: {
      take: async (tx, ctx, date) => void (await consumeQuota(tx, invoice(ctx, date))),
      record: async (tx, ctx, date) => void (await recordQuota(tx, invoice(ctx, date))),
    },
    settlement: treasury.calls,
  };
  /** What each module knows that matters before a return is filed. */
  const probes: DeclarationProbe[] = [
    auditIsca.declarationCheck,
    openCashDaysProbe,
    uninvoicedDeliveries,
  ];
  const returns = createFiscalDz({ db, chain: audit, probes, clients: clientDirectory });
  serializers.push(
    ...stock.serializers,
    ...treasury.serializers,
    salesDocumentSerializer,
    payrollRunSerializer,
  );
  return {
    modules: [
      entitlements.module,
      auth.module,
      superAdmin,
      storage.module,
      createCompany({ db, files }),
      auditIsca.module,
      products.module,
      stock.module,
      createSales(salesDeps),
      treasury.module,
      createCashVan({
        db,
        cache,
        snapshots: entitlements.snapshots,
        audit,
        fiscal: fiscalDz,
        stock: stock.vanStock,
        treasury: treasury.calls,
        sales: createVanSales(salesDeps),
        catalog: products.catalog,
        partners,
      }),
      returns,
      createPayrollHr({ db, files, audit, fiscal: fiscalDz }),
      createCustomFields({
        db,
        company: companyPrintSource(files),
        // Each module that owns a document adds its source here.
        sources: { ...treasury.prints, ...salesPrintSources({ partners }) },
        renderer: config.rendererUrl ? createPdfRenderer({ url: config.rendererUrl }) : null,
      }),
    ],
    sessions: auth.sessions,
    snapshots: entitlements.snapshots,
    auth,
    files,
    auditIsca: auditIsca.calls,
  };
}
