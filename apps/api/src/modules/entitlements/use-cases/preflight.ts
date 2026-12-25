import type { FlagKey, ModuleKey, PreflightResult } from '@zaki/contracts';
import type { PlatformTx } from '../../../platform/database/index.js';
import type { PreflightCheck } from '../ports.js';

export interface PreflightRequest {
  readonly tenantId: string;
  /** What `diffSnapshots(before, after)` lists as removed, dependants included. */
  readonly turnedOff: {
    readonly modules: readonly ModuleKey[];
    readonly flags: readonly FlagKey[];
  };
}

/** Asks each owner whether its feature can be switched off now. `tx` must be bound to the tenant. */
export async function runPreflight(
  checks: readonly PreflightCheck[],
  tx: PlatformTx,
  { tenantId, turnedOff }: PreflightRequest,
): Promise<PreflightResult> {
  const result: PreflightResult = { blockers: [], warnings: [] };
  const due = checks.filter((check) =>
    check.flag ? turnedOff.flags.includes(check.flag) : turnedOff.modules.includes(check.module),
  );
  // One after another: they share one database connection.
  for (const check of due) {
    const { blockers, warnings } = await check.run(tx, tenantId);
    const named = ({ code, count }: { code: string; count: number }) => ({
      module: check.module,
      code,
      count,
    });
    result.blockers.push(...blockers.map(named));
    result.warnings.push(...warnings.map(named));
  }
  // Silence must not look like an all-clear.
  for (const module of turnedOff.modules) {
    if (!checks.some((check) => check.module === module && !check.flag)) {
      result.warnings.push({ module, code: 'preflight.not_checked', count: 0 });
    }
  }
  return result;
}
