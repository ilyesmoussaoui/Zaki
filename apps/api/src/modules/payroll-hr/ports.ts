import type { Database, TenantTx } from '../../platform/database/index.js';
import type { DossierContext } from '../../platform/kernel/index.js';
import type { Files } from '../../platform/storage/index.js';
import type { AuditIsca } from '../audit-isca/index.js';
import type { FiscalDz } from '../fiscal-dz/index.js';

export interface Deps {
  readonly db: Database;
  readonly files: Files;
  readonly audit: Pick<AuditIsca, 'begin' | 'append'>;
  readonly fiscal: Pick<FiscalDz, 'rulesetOn' | 'rulesetById' | 'recordTax'>;
}

/** The company whose rows a query may touch. Row-level security checks the tenant again. */
export type Scope = Pick<DossierContext, 'tenantId' | 'dossierId'>;
export type { TenantTx };
