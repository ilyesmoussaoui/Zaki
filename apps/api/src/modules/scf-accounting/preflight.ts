import type { PreflightCheck } from '../entitlements/index.js';

/**
 * Months with entries that nobody locked yet. Switching the module off loses nothing.
 * The operator's database role cannot read the operations waiting for an entry, so they are
 * not counted here.
 */
export const accountingPreflight: PreflightCheck = {
  module: 'scf_accounting',
  async run(tx, tenantId) {
    const count = await tx.accountingPeriod.count({
      where: { tenantId, status: { not: 'LOCKED' }, journalEntries: { some: {} } },
    });
    return {
      blockers: [],
      warnings: count === 0 ? [] : [{ code: 'preflight.scf_accounting.open_period', count }],
    };
  },
};
