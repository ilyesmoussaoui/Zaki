import type { TenantTx } from '../../platform/database/index.js';
import type { DossierContext, ValidationScope } from '../../platform/kernel/index.js';

/** Given to payroll, which declares the same shape as a port. */
export interface CommissionSource {
  /**
   * Validated and unpaid commissions of reps who have an employee file, for months up to
   * `month` (`YYYY-MM`). Never negative. Nothing while the module is switched off.
   */
  due(
    tx: TenantTx,
    ctx: DossierContext,
    request: { readonly month: string },
  ): Promise<readonly DueCommission[]>;
  /** In the transaction that validates the payslips. Throws when one was paid meanwhile. */
  markPaid(
    tx: TenantTx,
    v: ValidationScope,
    paid: { readonly runId: string; readonly statementIds: readonly string[] },
  ): Promise<void>;
}
export interface DueCommission {
  readonly statementId: string;
  readonly employeeId: string;
  readonly month: string;
  readonly amount: string;
}
