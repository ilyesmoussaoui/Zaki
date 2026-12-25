import type { PreflightCheck } from '../entitlements/index.js';

/** Switching the module off hides a payroll that is prepared but not validated. */
export const payrollPreflight: PreflightCheck = {
  module: 'payroll_hr',
  async run(tx, tenantId) {
    const count = await tx.payrollRun.count({
      where: { tenantId, status: { in: ['DRAFT', 'CALCULATED'] } },
    });
    return {
      blockers: [],
      warnings: count === 0 ? [] : [{ code: 'preflight.payroll_hr.open_run', count }],
    };
  },
};
