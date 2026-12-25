import type { Database, TenantTx } from '../../platform/database/index.js';
import type { DossierContext, ValidationScope } from '../../platform/kernel/index.js';
import type { Files } from '../../platform/storage/index.js';
import type { AuditIsca } from '../audit-isca/index.js';
import type { FiscalDz } from '../fiscal-dz/index.js';

export interface CommissionDue {
  readonly statementId: string;
  readonly employeeId: string;
  /** The month the commission was earned, as `YYYY-MM`. */
  readonly month: string;
  readonly amount: string;
}

/** Commissions of sales reps, closed elsewhere and paid with the salary. */
export interface CommissionSource {
  /** What is closed and not paid yet, up to and including `month`. */
  due(
    tx: TenantTx,
    ctx: DossierContext,
    request: { readonly month: string },
  ): Promise<readonly CommissionDue[]>;
  /** Called once, in the transaction that validates the payroll. */
  markPaid(
    tx: TenantTx,
    v: ValidationScope,
    paid: { readonly runId: string; readonly statementIds: readonly string[] },
  ): Promise<void>;
}

export interface Deps {
  readonly db: Database;
  readonly files: Files;
  readonly audit: Pick<AuditIsca, 'begin' | 'append'>;
  readonly fiscal: Pick<FiscalDz, 'rulesetOn' | 'rulesetById' | 'recordTax'>;
  /** Absent: no commission is ever due. */
  readonly commissions?: CommissionSource;
}

/** The company whose rows a query may touch. Row-level security checks the tenant again. */
export type Scope = Pick<DossierContext, 'tenantId' | 'dossierId'>;
export type { TenantTx };
