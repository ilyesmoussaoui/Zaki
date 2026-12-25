import type { SalesDocumentRecord } from '@zaki/fiscal-engine';
import type { Cache } from '../../platform/cache/index.js';
import type { Database, TenantTx } from '../../platform/database/index.js';
import type { SnapshotProvider, ValidationScope } from '../../platform/kernel/index.js';
import type { AuditIsca, ChainStamp } from '../audit-isca/index.js';
import type { Catalog } from '../catalog-colisage/index.js';
import type { FiscalDz } from '../fiscal-dz/index.js';
import type { VanStock } from '../inventory/index.js';
import type { Partners } from '../partners/index.js';
import type { Treasury } from '../treasury/index.js';

/** What the van module asks of sales. */
export interface VanSales {
  /**
   * Saves a BL or an invoice that a van already hashed, with its debt and its tax. It has
   * happened, so it is never refused for what it says: what the office would not have allowed is
   * returned. The goods and the money are imported right after, in the same transaction.
   */
  importValidated(
    tx: TenantTx,
    device: ValidationScope,
    record: SalesDocumentRecord,
    stamp: ChainStamp,
  ): Promise<{ readonly anomalies: readonly ReportedAnomaly[] }>;
}
/** `code` says what is wrong, the rest gives the figures. */
export interface ReportedAnomaly {
  readonly code: string;
  readonly [detail: string]: string | null;
}

export interface CashVanDeps {
  readonly db: Database;
  readonly cache: Cache;
  readonly snapshots: SnapshotProvider;
  readonly audit: AuditIsca;
  readonly fiscal: FiscalDz;
  readonly stock: VanStock;
  readonly treasury: Pick<
    Treasury,
    'importTransaction' | 'importClosing' | 'moveCash' | 'ensureCheckPortfolio'
  >;
  readonly sales: VanSales;
  readonly catalog: Pick<Catalog, 'tariffsFor'>;
  readonly partners: Partners;
}
