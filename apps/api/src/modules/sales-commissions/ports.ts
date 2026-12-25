import type { Database } from '../../platform/database/index.js';
import type { AuditIsca } from '../audit-isca/index.js';
import type { Partners } from '../partners/index.js';
import type { Collections } from '../treasury/index.js';

export interface CommissionDeps {
  readonly db: Database;
  readonly auditIsca: Pick<AuditIsca, 'begin'>;
  readonly partners: Partners;
  /** `createTreasury(…).collections` */
  readonly collections: Collections;
}
