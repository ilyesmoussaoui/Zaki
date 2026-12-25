import type { TenantTx } from '../../platform/database/index.js';
import type { DossierContext, ValidationScope } from '../../platform/kernel/index.js';

/**
 * Every movement writes and chains its own stock operation in the caller's transaction.
 * Quantities are in base units and positive: the method gives the direction. Lines for a
 * service are the caller's to leave out.
 */
export interface Inventory {
  /**
   * Takes goods out at the current PMP. Lots follow the caller's choice, else FEFO when the
   * tenant has it. Throws `inventory.insufficient_stock` unless negative stock is allowed.
   */
  issueSale(tx: TenantTx, v: ValidationScope, sale: SaleMovement): Promise<StockResult>;
  /** Goods physically back on an avoir. They return at the cost they left with. */
  returnSale(tx: TenantTx, v: ValidationScope, avoir: SaleReturn): Promise<StockResult>;
  /** Goods in at `unitCost`, which moves the PMP. */
  receivePurchase(tx: TenantTx, v: ValidationScope, receipt: PurchaseReceipt): Promise<StockResult>;
  returnPurchase(tx: TenantTx, v: ValidationScope, avoir: PurchaseReturn): Promise<StockResult>;
  /**
   * A cost known late: a different invoice price, or import charges. Only the part still in
   * stock changes the PMP. The rest is returned, to be charged to the margin of the period.
   */
  revalue(
    tx: TenantTx,
    v: ValidationScope,
    request: {
      readonly purchaseDocumentId: string;
      readonly date: string;
      readonly reason: string;
      readonly lines: readonly {
        readonly productId: string;
        /** Where the goods were received. Only for the stock card: the PMP is company-wide. */
        readonly warehouseId: string;
        /** Base units that the amount belongs to, to know which part of them is still here. */
        readonly quantity: string;
        /** Signed, for all these units together. */
        readonly amount: string;
      }[];
    },
  ): Promise<{ readonly onSoldGoods: string }>;

  /** Current PMP per product, for the margin check. Null when the product never had stock. */
  costs(
    tx: TenantTx,
    ctx: DossierContext,
    productIds: readonly string[],
  ): Promise<Map<string, string | null>>;
  /** On hand and not reserved. */
  available(
    tx: TenantTx,
    ctx: DossierContext,
    request: { readonly warehouseId: string; readonly productIds: readonly string[] },
  ): Promise<Map<string, string>>;

  /** For a validated BC. Issuing a line that has a reservation consumes it. */
  reserve(tx: TenantTx, v: ValidationScope, lines: readonly SaleLine[]): Promise<void>;
  release(tx: TenantTx, v: ValidationScope, salesLineIds: readonly string[]): Promise<void>;
}

export interface LotQuantity {
  readonly lotId: string;
  readonly quantity: string;
}
export interface SaleLine {
  readonly salesLineId: string;
  /** The BC line whose reservation this one uses up. */
  readonly reservedLineId?: string | null;
  readonly productId: string;
  readonly warehouseId: string;
  readonly quantity: string;
  readonly packagingId: string | null;
  readonly packagingQuantity: string | null;
  readonly lots?: readonly LotQuantity[];
}
export interface SaleMovement {
  readonly salesDocumentId: string;
  readonly date: string;
  readonly lines: readonly SaleLine[];
}
export interface SaleReturn extends SaleMovement {
  /** `originalLineId` is the line that issued the goods: the BL line, or the direct Facture's. */
  readonly lines: readonly (SaleLine & { readonly originalLineId: string })[];
}

export interface PurchaseLine {
  readonly purchaseLineId: string;
  readonly productId: string;
  readonly warehouseId: string;
  readonly quantity: string;
  readonly packagingId: string | null;
  readonly packagingQuantity: string | null;
}
export interface NewLot {
  readonly number: string;
  readonly manufacturedOn: string | null;
  readonly expiresOn: string | null;
  readonly quantity: string;
}
export interface PurchaseReceipt {
  readonly purchaseDocumentId: string;
  readonly date: string;
  readonly lines: readonly (PurchaseLine & {
    /** Excluding recoverable TVA, in dinars. */
    readonly unitCost: string;
    readonly lots?: readonly NewLot[];
  })[];
}
export interface PurchaseReturn {
  readonly purchaseDocumentId: string;
  readonly date: string;
  readonly lines: readonly (PurchaseLine & { readonly lots?: readonly LotQuantity[] })[];
}

export interface StockResult {
  readonly operationId: string;
  readonly lines: readonly {
    /** The `salesLineId` or `purchaseLineId` that was passed in. */
    readonly lineId: string;
    readonly unitCost: string;
    readonly value: string;
    readonly lots: readonly LotQuantity[];
  }[];
}
