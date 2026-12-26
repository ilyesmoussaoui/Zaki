import { createPdfRenderer, embeddedFontCss } from '@zaki/print/node';
import type { AuditIscaModule, ChainSerializer } from './modules/audit-isca/index.js';
import { cashVanPreflight, createCashVan } from './modules/cash-van/index.js';
import { createCatalog, provisionCatalog, tvaRatesFrom } from './modules/catalog-colisage/index.js';
import { companyPrintSource, createCompany } from './modules/company/index.js';
import { createClientCopies, createCustomFields } from './modules/custom-fields/index.js';
import {
  consumeQuota,
  recordQuota,
  type PreflightCheck,
  type QuotaRequest,
} from './modules/entitlements/index.js';
import {
  createFiscalDz,
  fiscalDz,
  g50Serializer,
  type DeclarationProbe,
} from './modules/fiscal-dz/index.js';
import { createOrderPortal, portalPreflight } from './modules/order-portal/index.js';
import type { Hasher } from './modules/auth-rbac/index.js';
import { createImportD10, importPreflight } from './modules/import-d10/index.js';
import {
  createInventory,
  createPackagingDeposits,
  depositsPreflight,
  lotsPreflight,
  multiWarehousePreflight,
  provisionInventory,
  stockOperationSerializer,
  stockTransferPrint,
  stockValueOn,
} from './modules/inventory/index.js';
import { createPartners, customerBalanceOn, supplierBalanceOn } from './modules/partners/index.js';
import {
  createPayrollHr,
  payrollPreflight,
  payrollRunSerializer,
} from './modules/payroll-hr/index.js';
import {
  countInvoicesInDraft,
  createPurchasing,
  purchaseDocumentPrint,
  purchaseDocumentSerializer,
  purchaseReader,
  supplierSettlements,
} from './modules/purchasing/index.js';
import { commissionsPreflight, createCommissions } from './modules/sales-commissions/index.js';
import {
  checkPortfolioPreflight,
  closingSerializer,
  createTreasury,
  openCashDaysProbe,
  provisionTreasury,
  transactionSerializer,
  treasuryBalancesOn,
} from './modules/treasury/index.js';
import {
  clientDirectory,
  clientTerms,
  createOrderDesk,
  createSales,
  createSalesSettlement,
  createVanSales,
  sales,
  salesDocumentSerializer,
  salesPrintSources,
  uninvoicedDeliveries,
  uninvoicedSalesBetween,
  type SalesDeps,
} from './modules/sales-wholesale/index.js';
import {
  createOwnerBoard,
  createReportsExports,
  createSalesReports,
  ownerAlertsPreflight,
  type OwnerDeps,
} from './modules/reports-exports/index.js';
import {
  accountingPreflight,
  createScfAccounting,
  periodLockSerializer,
} from './modules/scf-accounting/index.js';
import type { ProvisionCompany } from './modules/super-admin/index.js';
import type { Cache } from './platform/cache/index.js';
import type { Database } from './platform/database/index.js';
import type { ApiModule, DossierContext, SnapshotProvider } from './platform/kernel/index.js';
import type { Files } from './platform/storage/index.js';

/** How the verifier rebuilds each kind of record from its rows. One per table that is hashed. */
export const CHAIN_SERIALIZERS: readonly ChainSerializer[] = [
  stockOperationSerializer,
  purchaseDocumentSerializer,
  salesDocumentSerializer,
  transactionSerializer,
  closingSerializer,
  g50Serializer,
  payrollRunSerializer,
  periodLockSerializer,
];

/** What has to be finished before a module or an option may be switched off. */
export const PREFLIGHT_CHECKS: readonly PreflightCheck[] = [
  multiWarehousePreflight,
  lotsPreflight,
  depositsPreflight,
  checkPortfolioPreflight,
  payrollPreflight,
  accountingPreflight,
  commissionsPreflight,
  cashVanPreflight,
  importPreflight,
  portalPreflight,
  ownerAlertsPreflight,
];

/** What a new company starts with. */
export const provisionCompany: ProvisionCompany = async (tx, company) => {
  await provisionCatalog(tx, company);
  await provisionInventory(tx, company);
  await provisionTreasury(tx, company);
};

const invoice = (ctx: DossierContext, fiscalDate: string): QuotaRequest => ({
  snapshot: ctx.entitlements,
  key: 'max_monthly_invoices',
  fiscalDate,
});

const purchasesNotEntered: DeclarationProbe = async (tx, scope) => {
  const count = await countInvoicesInDraft(tx, scope);
  return count === 0
    ? []
    : [{ code: 'PURCHASES_NOT_ENTERED', severity: 'WARNING', count, params: {} }];
};

/** The business modules, the same in the cloud and on a customer's server. */
export function createErp(parts: {
  readonly db: Database;
  readonly cache: Cache;
  readonly files: Files;
  readonly snapshots: SnapshotProvider;
  /** Every customer this server works for, for the jobs. */
  readonly tenants: () => Promise<readonly string[]>;
  readonly auditIsca: AuditIscaModule;
  /** The PDF service, or null when documents print from the browser. */
  readonly rendererUrl: string | null;
  readonly version: string;
  /** The one of the staff logins: its limit on memory holds for one instance. */
  readonly hasher: Hasher;
  readonly publicUrl: string;
  readonly owner: Pick<OwnerDeps, 'messaging' | 'signingKey' | 'log' | 'clock'>;
}): ApiModule[] {
  const { db, cache, files, snapshots, tenants, auditIsca, rendererUrl, version, owner } = parts;
  const audit = auditIsca.calls;
  const renderer = rendererUrl ? createPdfRenderer({ url: rendererUrl }) : null;
  const partners = createPartners({
    CUSTOMER: createSalesSettlement(fiscalDz),
    SUPPLIER: supplierSettlements,
  });
  const stock = createInventory({
    db,
    audit,
    fiscal: fiscalDz,
    watch: { tenants, snapshots },
  });
  const packaging = createPackagingDeposits({ db, audit, partners });
  const catalog = createCatalog({
    db,
    stock: stock.stock,
    clients: clientTerms,
    tva: tvaRatesFrom(fiscalDz),
  });
  const purchasing = createPurchasing({
    db,
    audit,
    partners,
    fiscal: fiscalDz,
    inventory: stock.inventory,
    deposits: packaging.deposits,
  });
  const treasury = createTreasury({
    db,
    files,
    partners,
    fiscalDz,
    auditIsca: audit,
    sales,
    purchases: purchaseReader,
  });
  const commissions = createCommissions({
    db,
    auditIsca: audit,
    partners,
    collections: treasury.collections,
  });
  const salesDeps: SalesDeps = {
    db,
    audit,
    partners,
    catalog: catalog.catalog,
    inventory: stock.inventory,
    deposits: packaging.deposits,
    fiscal: fiscalDz,
    quota: {
      take: async (tx, ctx, date) => void (await consumeQuota(tx, invoice(ctx, date))),
      record: async (tx, ctx, date) => void (await recordQuota(tx, invoice(ctx, date))),
    },
    settlement: treasury.calls,
  };
  const prints = {
    db,
    company: companyPrintSource(files),
    sources: {
      ...treasury.prints,
      ...salesPrintSources({ partners, deposits: packaging.deposits }),
      stockTransfer: stockTransferPrint,
      purchaseDocument: purchaseDocumentPrint,
    },
    renderer,
  };
  /** What each module knows that matters before a return is filed. */
  const probes: DeclarationProbe[] = [
    auditIsca.declarationCheck,
    uninvoicedDeliveries,
    purchasesNotEntered,
    openCashDaysProbe,
  ];
  return [
    createCompany({ db, files }),
    auditIsca.module,
    createFiscalDz({ db, chain: audit, probes, clients: clientDirectory }),
    catalog.module,
    stock.module,
    packaging.module,
    purchasing.module,
    createImportD10({
      db,
      audit,
      fiscal: fiscalDz,
      partners,
      inventory: stock.inventory,
      purchases: purchasing.purchases,
    }),
    createSales(salesDeps),
    treasury.module,
    createCashVan({
      db,
      cache,
      snapshots,
      audit,
      partners,
      fiscal: fiscalDz,
      stock: stock.vanStock,
      treasury: treasury.calls,
      sales: createVanSales(salesDeps),
      catalog: catalog.catalog,
    }),
    commissions.module,
    createPayrollHr({
      db,
      files,
      audit,
      fiscal: fiscalDz,
      commissions: commissions.source,
    }),
    createSalesReports({ db }),
    createReportsExports({
      db,
      files,
      evidence: auditIsca.evidence,
      fiscal: fiscalDz,
      pdf:
        renderer &&
        ((page) => renderer.pdf({ ...page, paper: 'A4', replacedTemplateBecause: null })),
      fonts: embeddedFontCss,
      version,
    }),
    createScfAccounting({
      db,
      snapshots,
      auditIsca: audit,
      partners,
      subLedgers: {
        customers: customerBalanceOn,
        suppliers: supplierBalanceOn,
        stockValue: stockValueOn,
        treasury: treasuryBalancesOn,
      },
      uninvoicedSales: uninvoicedSalesBetween,
    }),
    createCustomFields(prints),
    createOrderPortal({
      db,
      cache,
      files,
      snapshots,
      hasher: parts.hasher,
      catalog: catalog.catalog,
      inventory: stock.inventory,
      partners,
      desk: createOrderDesk(salesDeps),
      invoiceCopy: createClientCopies(prints),
      publicUrl: parts.publicUrl,
    }),
    createOwnerBoard({ db, snapshots, partners, ...owner }),
  ];
}
