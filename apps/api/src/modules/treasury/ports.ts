import type { Database } from '../../platform/database/index.js';
import type { AuditIsca } from '../audit-isca/index.js';
import type { FiscalDz } from '../fiscal-dz/index.js';
import type { Partners } from '../partners/index.js';
import type { Sales } from '../sales-wholesale/index.js';

export interface TreasuryDeps {
  readonly db: Database;
  readonly partners: Partners;
  readonly fiscalDz: FiscalDz;
  readonly auditIsca: AuditIsca;
  readonly sales: Sales;
}
