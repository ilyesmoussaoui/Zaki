import type { Database, TenantTx } from '../../platform/database/index.js';
import type { DossierContext, SnapshotProvider } from '../../platform/kernel/index.js';
import type { AuditIsca } from '../audit-isca/index.js';

/** Names of clients and suppliers. The `partners` module has these calls under these names. */
export interface PartnerNames {
  summaries(
    tx: TenantTx,
    ids: readonly string[],
  ): Promise<readonly { readonly id: string; readonly code: string; readonly name: string }[]>;
  /** Ids, best names first. */
  search(tx: TenantTx, text: string, limit: number): Promise<readonly string[]>;
}

/** Balance of one company at the end of a day, as the module that owns the ledger knows it. */
type BalanceOn<T> = (tx: TenantTx, ctx: DossierContext, asOf: string) => Promise<T>;
/**
 * Compared with the accounts on the controls screen. A module that is missing here is shown
 * as "not compared", never as correct.
 */
export interface SubLedgers {
  /** What clients owe, minus their advances. */
  readonly customers?: BalanceOn<string>;
  /** What we owe suppliers, minus our advances. */
  readonly suppliers?: BalanceOn<string>;
  readonly stockValue?: BalanceOn<string>;
  readonly treasury?: BalanceOn<
    readonly { readonly accountId: string; readonly name: string; readonly balance: string }[]
  >;
}

/** What is left to invoice of one BL, without the deposit on crates. */
export interface UninvoicedSale {
  readonly id: string;
  readonly number: string;
  readonly date: string;
  readonly partnerId: string;
  readonly partnerName: string;
  readonly goodsHt: string;
  readonly servicesHt: string;
  readonly tva: string;
}

export interface ScfDeps {
  readonly db: Database;
  readonly snapshots: SnapshotProvider;
  readonly auditIsca: Pick<AuditIsca, 'begin' | 'append'>;
  readonly partners: PartnerNames;
  readonly subLedgers: SubLedgers;
  /** BLs dated `from` to `to` that no invoice covered at the end of `to`. */
  readonly uninvoicedSales?: (
    tx: TenantTx,
    ctx: DossierContext,
    range: { readonly from: string; readonly to: string },
  ) => Promise<readonly UninvoicedSale[]>;
  /** Read when an event arrives, because an event carries no request. */
  readonly clock?: () => Date;
}
