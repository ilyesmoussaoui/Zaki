import type { Database } from '../../platform/database/index.js';
import type { AuditIsca } from '../audit-isca/index.js';
import type { FiscalDz } from '../fiscal-dz/index.js';
import type { Inventory, PackagingDeposits } from '../inventory/index.js';
import type { Partners } from '../partners/index.js';

export interface PurchasingDeps {
  readonly db: Database;
  readonly audit: AuditIsca;
  readonly fiscal: FiscalDz;
  readonly partners: Partners;
  readonly inventory: Inventory;
  readonly deposits: PackagingDeposits;
}
