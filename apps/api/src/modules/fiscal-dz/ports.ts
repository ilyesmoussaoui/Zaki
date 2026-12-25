import type { api } from '@zaki/contracts';
import type { CanonicalValue } from '@zaki/fiscal-engine';
import type { Database, TenantTx } from '../../platform/database/index.js';
import type { DossierContext, ValidationScope } from '../../platform/kernel/index.js';

export type DeclarationCheck = api.DeclarationCheck;

/** The hash chain, from audit-isca. */
export interface Chain {
  begin(tx: TenantTx, ctx: DossierContext): Promise<ValidationScope>;
  append(
    tx: TenantTx,
    v: ValidationScope,
    record: {
      readonly type: 'G50_FILING';
      readonly id: string;
      readonly documentNumber: string | null;
      readonly payload: { readonly schema: string; readonly [key: string]: CanonicalValue };
    },
  ): Promise<{
    readonly chainId: string;
    readonly sequenceNo: bigint;
    readonly prevHash: string;
    readonly recordHash: string;
  }>;
}

export interface CheckScope {
  readonly tenantId: string;
  readonly dossierId: string;
  /** First and last day, `YYYY-MM-DD`. */
  readonly from: string;
  readonly to: string;
  readonly now: Date;
}
/**
 * What another module knows that matters before a return is filed: deliveries without an
 * invoice (sales), an open cash day (treasury), supplier invoices still in draft (purchasing),
 * a van that has not synchronised (cash-van), the state of the chain (audit-isca). Answers
 * nothing when all is well.
 */
export type DeclarationProbe = (
  tx: TenantTx,
  scope: CheckScope,
) => Promise<readonly DeclarationCheck[]>;

/** Who a client is today, with the state of the checks the law asks for. From sales. */
export interface ClientIdentity {
  readonly name: string;
  readonly nif: string | null;
  readonly rc: string | null;
  readonly ai: string | null;
  readonly address: string | null;
  readonly nifState: VerificationState;
  readonly rcState: VerificationState;
}
export type VerificationState = 'UNVERIFIED' | 'VERIFIED' | 'STALE' | 'INVALID';
export type ClientDirectory = (
  tx: TenantTx,
  partnerIds: readonly string[],
  now: Date,
) => Promise<ReadonlyMap<string, ClientIdentity>>;

export interface Deps {
  readonly db: Database;
  readonly chain: Chain;
  readonly probes: readonly DeclarationProbe[];
  readonly clients: ClientDirectory;
}
