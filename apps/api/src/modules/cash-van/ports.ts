import type { Cache } from '../../platform/cache/index.js';
import type { Database } from '../../platform/database/index.js';
import type { SnapshotProvider } from '../../platform/kernel/index.js';
import type { AuditIsca } from '../audit-isca/index.js';
import type { Catalog } from '../catalog-colisage/index.js';
import type { FiscalDz } from '../fiscal-dz/index.js';
import type { VanStock } from '../inventory/index.js';
import type { Partners } from '../partners/index.js';
import type { VanSales } from '../sales-wholesale/index.js';
import type { Treasury } from '../treasury/index.js';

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
    'importTransaction' | 'importClosing' | 'moveCash' | 'recordCount' | 'ensureCheckPortfolio'
  >;
  readonly sales: VanSales;
  readonly catalog: Pick<Catalog, 'tariffsFor'>;
  readonly partners: Partners;
}
