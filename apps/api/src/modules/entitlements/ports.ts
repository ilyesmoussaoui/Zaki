import type { FlagKey, ModuleKey } from '@zaki/contracts';
import type { PlatformTx } from '../../platform/database/index.js';

export interface PreflightFinding {
  /** Translation key, for example `preflight.cash_van_dsd.open_tour`. */
  readonly code: string;
  readonly count: number;
}

/**
 * Written by the module that owns the data, and given to the composition root. It reads that
 * module's own tables inside `tx`, which is bound to the tenant.
 */
export interface PreflightCheck {
  /** Runs when this module, or this flag of it, is about to be switched off. */
  readonly module: ModuleKey;
  readonly flag?: FlagKey;
  run(
    tx: PlatformTx,
    tenantId: string,
  ): Promise<{
    /** Must be cleared first, for example a van still on tour. */
    readonly blockers: readonly PreflightFinding[];
    /** Shown to the operator, for example lots that will be hidden. */
    readonly warnings: readonly PreflightFinding[];
  }>;
}

/** The latest instant in the server's own hash chain. Implemented by audit-isca. */
export interface TrustedClock {
  lastRecordedAt(tenantId: string): Promise<Date | null>;
}

/** Who this local server is. */
export interface LocalNode {
  readonly tenantId: string;
  /** PEM, or raw base64url as in `sync_nodes.public_key`. */
  readonly publicKey: string;
}

/** Counts what exists now, to repair a quota counter. Implemented by the module that owns the rows. */
export type QuotaCount = () => Promise<number>;
