import type { Database } from '../../platform/database/index.js';
import type { SnapshotProvider } from '../../platform/kernel/index.js';
import type { AuditIsca } from '../audit-isca/index.js';
import type { Partners } from '../partners/index.js';
import type { FiscalDz } from '../fiscal-dz/index.js';

export interface InventoryDeps {
  readonly db: Database;
  readonly audit: AuditIsca;
  readonly fiscal: Pick<FiscalDz, 'allocateNumber'>;
  /** Whom to warn about lots that expire. Without it, nobody is: the screens still show them. */
  readonly watch?: {
    /** Every customer of this installation. */
    readonly tenants: () => Promise<readonly string[]>;
    readonly snapshots: SnapshotProvider;
  };
}

export interface DepositDeps {
  readonly db: Database;
  readonly audit: AuditIsca;
  readonly partners: Pick<Partners, 'ledger'>;
}
