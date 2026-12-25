import type { PreflightCheck } from '../entitlements/index.js';

/** Files in work are hidden with the module. Goods already received keep their cost. */
export const importPreflight: PreflightCheck = {
  module: 'import_d10',
  async run(tx, tenantId) {
    const count = await tx.importFile.count({
      where: { tenantId, status: { notIn: ['CLOSED', 'CANCELLED'] } },
    });
    return {
      blockers: [],
      warnings: count === 0 ? [] : [{ code: 'preflight.import_d10.open_file', count }],
    };
  },
};
