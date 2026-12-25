import { createPdfRenderer, embeddedFontCss } from '@zaki/print/node';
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
import { createImportD10, importPreflight } from './modules/import-d10/index.js';
import {
  createInventory,
  multiWarehousePreflight,
  provisionInventory,
  stockOperationSerializer,
  stockTransferPrint,
} from './modules/inventory/index.js';
import { createPartners } from './modules/partners/index.js';
import {
  createPayrollHr,
  payrollPreflight,
  payrollRunSerializer,
} from './modules/payroll-hr/index.js';
import {
  createPurchasing,
  purchaseDocumentPrint,
  purchaseDocumentSerializer,
  supplierSettlements,
} from './modules/purchasing/index.js';
import { createReportsExports } from './modules/reports-exports/index.js';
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
  payrollPreflight,
  importPreflight,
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
  readonly auditIsca: AuditIscaModule;
  /** The PDF service, or null when documents print from the browser. */
  readonly rendererUrl: string | null;
  /** Printed in the export pack: the release that made it. */
  readonly version: string;
}): ApiModule[] {
  const { db, files, snapshots, auditIsca, rendererUrl, version } = parts;
  const renderer = rendererUrl ? createPdfRenderer({ url: rendererUrl }) : null;
  const audit = auditIsca.calls;
  const partners = createPartners({ SUPPLIER: supplierSettlements });
  const stock = createInventory({ db, audit, fiscal: fiscalDz });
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
  });
  /** What each module knows that matters before a return is filed. */
  const probes: DeclarationProbe[] = [auditIsca.declarationCheck];
  return [
    createCompany({ db, files }),
    auditIsca.module,
    createFiscalDz({ db, chain: audit, probes, clients: clientDirectory }),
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
    catalog.module,
    stock.module,
    purchasing.module,
    createImportD10({
      db,
      audit,
      fiscal: fiscalDz,
      partners,
      inventory: stock.inventory,
      purchases: purchasing.purchases,
    }),
    createSales({ db, audit, partners }).module,
    createPayrollHr({ db, files, audit, fiscal: fiscalDz }),
    createScfAccounting({ db, snapshots, auditIsca: audit, partners, subLedgers: {} }),
    createCustomFields({
      db,
      company: companyPrintSource(files),
      sources: { stockTransfer: stockTransferPrint, purchaseDocument: purchaseDocumentPrint },
      renderer,
    }),
  ];
}
