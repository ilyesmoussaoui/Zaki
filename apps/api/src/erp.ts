import { createPdfRenderer } from '@zaki/print/node';
import type { AuditIscaModule, ChainSerializer } from './modules/audit-isca/index.js';
import { createCatalog, provisionCatalog, tvaRatesFrom } from './modules/catalog-colisage/index.js';
import { companyPrintSource, createCompany } from './modules/company/index.js';
import { createCustomFields } from './modules/custom-fields/index.js';
import type { PreflightCheck } from './modules/entitlements/index.js';
import {
  createFiscalDz,
  fiscalDz,
  g50Serializer,
  type DeclarationProbe,
} from './modules/fiscal-dz/index.js';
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
import { createPartners } from './modules/partners/index.js';
import {
  createPayrollHr,
  payrollPreflight,
  payrollRunSerializer,
} from './modules/payroll-hr/index.js';
import {
  createPurchasing,
  purchaseDeclarationCheck,
  purchaseDocumentPrint,
  purchaseDocumentSerializer,
  supplierSettlements,
} from './modules/purchasing/index.js';
import { closingSerializer, transactionSerializer } from './modules/treasury/index.js';
import { clientDirectory, clientTerms, createSales } from './modules/sales-wholesale/index.js';
import { createScfAccounting, periodLockSerializer } from './modules/scf-accounting/index.js';
import type { ProvisionCompany } from './modules/super-admin/index.js';
import type { Database } from './platform/database/index.js';
import type { ApiModule, SnapshotProvider } from './platform/kernel/index.js';
import type { Files } from './platform/storage/index.js';

/** How the verifier rebuilds each kind of record from its rows. One per table that is hashed. */
export const CHAIN_SERIALIZERS: readonly ChainSerializer[] = [
  stockOperationSerializer,
  purchaseDocumentSerializer,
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
  payrollPreflight,
];

/** What a new company starts with. */
export const provisionCompany: ProvisionCompany = async (tx, company) => {
  await provisionCatalog(tx, company);
  await provisionInventory(tx, company);
};

/** The business modules, the same in the cloud and on a customer's server. */
export function createErp(parts: {
  readonly db: Database;
  readonly files: Files;
  readonly snapshots: SnapshotProvider;
  /** Every customer this server works for, for the jobs. */
  readonly tenants: () => Promise<readonly string[]>;
  readonly auditIsca: AuditIscaModule;
  /** The PDF service, or null when documents print from the browser. */
  readonly rendererUrl: string | null;
}): ApiModule[] {
  const { db, files, snapshots, tenants, auditIsca, rendererUrl } = parts;
  const audit = auditIsca.calls;
  const partners = createPartners({ SUPPLIER: supplierSettlements });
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
  /** What each module knows that matters before a return is filed. */
  const probes: DeclarationProbe[] = [auditIsca.declarationCheck, purchaseDeclarationCheck];
  return [
    createCompany({ db, files }),
    auditIsca.module,
    createFiscalDz({ db, chain: audit, probes, clients: clientDirectory }),
    catalog.module,
    stock.module,
    packaging.module,
    purchasing.module,
    createSales({ db, audit, partners }).module,
    createPayrollHr({ db, files, audit, fiscal: fiscalDz }),
    createScfAccounting({
      db,
      snapshots,
      auditIsca: audit,
      partners,
      subLedgers: { stockValue: stockValueOn },
    }),
    createCustomFields({
      db,
      company: companyPrintSource(files),
      sources: { stockTransfer: stockTransferPrint, purchaseDocument: purchaseDocumentPrint },
      renderer: rendererUrl ? createPdfRenderer({ url: rendererUrl }) : null,
    }),
  ];
}
