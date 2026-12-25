import type { Database, TenantTx } from '../../platform/database/index.js';
import type { Files } from '../../platform/storage/index.js';
import type { AuditIsca } from '../audit-isca/index.js';
import type { FiscalDz } from '../fiscal-dz/index.js';
import type { Partners } from '../partners/index.js';
import type { Sales } from '../sales-wholesale/index.js';

/** Implemented by purchasing. */
export interface PurchaseReader {
  /** Validated avoirs of a supplier invoice. Their TVA was already given back. */
  avoirsOf(tx: TenantTx, purchaseDocumentId: string): Promise<readonly string[]>;
  /** Number of each document as the supplier printed it, or ours without one. */
  references(
    tx: TenantTx,
    documentIds: readonly string[],
  ): Promise<ReadonlyMap<string, string | null>>;
}

export interface TreasuryDeps {
  readonly db: Database;
  /** For the receipt of an expense. */
  readonly files: Pick<Files, 'isFrom' | 'read'>;
  readonly partners: Partners;
  readonly fiscalDz: FiscalDz;
  readonly auditIsca: AuditIsca;
  readonly sales: Sales;
  readonly purchases: PurchaseReader;
}
