import type { Database, TenantTx } from '../../platform/database/index.js';
import type { TenantContext } from '../../platform/kernel/index.js';
import type { Exact } from './domain/decimal.js';

/** Stock and cost sit in a higher layer. Implemented by inventory. */
export interface StockReader {
  /** PMP per product. Absent before the first receipt, or when no company is chosen. */
  costs(
    tx: TenantTx,
    ctx: Pick<TenantContext, 'tenantId' | 'dossierId'>,
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, Exact>>;
  read(
    tx: TenantTx,
    ctx: TenantContext,
    productIds: readonly string[],
  ): Promise<ReadonlyMap<string, ProductStock>>;
}
export interface ProductStock {
  /** Only the warehouses this user may see. */
  readonly levels: readonly {
    readonly warehouseId: string;
    readonly onHand: Exact;
    readonly reserved: Exact;
  }[];
  /** Null before the first receipt. */
  readonly pmp: Exact | null;
}

/** Which price tier a client buys at. Implemented by sales-wholesale, which owns clients. */
export interface ClientTerms {
  /** Null when there is no such client. */
  read(
    tx: TenantTx,
    ctx: TenantContext,
    clientId: string,
  ): Promise<{ readonly priceTierId: string | null } | null>;
}

/** TVA rates by code on a date. Implemented by fiscal-dz. Empty when no ruleset is published. */
export interface TvaRates {
  on(tx: TenantTx, date: string): Promise<ReadonlyMap<string, string>>;
}

export interface CatalogDeps {
  readonly db: Database;
  readonly stock: StockReader;
  readonly clients: ClientTerms;
  readonly tva: TvaRates;
}
