import type { Database } from '../../platform/database/index.js';
import type { AuditIsca } from '../audit-isca/index.js';
import type { FiscalDz } from '../fiscal-dz/index.js';
import type { Inventory } from '../inventory/index.js';
import type { Partners } from '../partners/index.js';
import type { Purchases } from '../purchasing/index.js';

export interface ImportDeps {
  readonly db: Database;
  readonly audit: AuditIsca;
  readonly fiscal: FiscalDz;
  readonly partners: Partners;
  readonly inventory: Pick<Inventory, 'defaultWarehouse'>;
  readonly purchases: Purchases;
}
