import type { api } from '@zaki/contracts';
import type { StockOperationRecord } from '@zaki/fiscal-engine';
import type { $Enums, TenantTx } from '../../platform/database/index.js';
import type { DossierContext, ValidationScope } from '../../platform/kernel/index.js';
import type { ChainStamp } from '../audit-isca/index.js';

/**
 * Every movement writes and chains its own stock operation in the caller's transaction.
 * Quantities are in base units and positive: the method gives the direction. Lines for a
 * service are the caller's to leave out.
 */
export interface Inventory {
  /**
   * Takes goods out at the current PMP. Lots follow the caller's choice, else first expired, first
   * out. Without `batch_fefo` goods have no lot. Throws `inventory.insufficient_stock` unless
   * negative stock is allowed, and `inventory.lots_not_sellable` when only expired or blocked
   * lots are left.
   */
  issueSale(tx: TenantTx, v: ValidationScope, sale: SaleMovement): Promise<StockResult>;
  /**
   * Goods physically back on an avoir. They return at the cost they left with, and to the lots they
   * left from unless the caller names others.
   */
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
  /**
   * What sales lines cost per base unit when their goods left, van sales included. A line whose
   * cost is not known yet is left out.
   */
  saleCosts(
    tx: TenantTx,
    ctx: DossierContext,
    salesLineIds: readonly string[],
  ): Promise<ReadonlyMap<string, string>>;
  /** On hand, not reserved, and neither expired nor blocked. */
  available(
    tx: TenantTx,
    ctx: DossierContext,
    request: { readonly warehouseId: string; readonly productIds: readonly string[] },
  ): Promise<Map<string, string>>;

  /** Where goods of a document go when nobody chose: the default warehouse of the company. */
  defaultWarehouse(tx: TenantTx, ctx: DossierContext): Promise<string>;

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
  readonly lines: readonly (PurchaseLine & {
    /** The lot that goes back. Left out: first expired first, expired goods included. */
    readonly lotNumber?: string | null;
    readonly lots?: readonly LotQuantity[];
  })[];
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

/**
 * Stock of a van, for the module that runs the tours. A van is a warehouse of kind VAN. The office
 * loads and empties it; in between, the phone writes its own operations and sends them later.
 */
export interface VanStock {
  /** A loading or return slip, as a draft. Quantities are in packagings. */
  openTransfer(tx: TenantTx, ctx: DossierContext, transfer: VanTransfer): Promise<string>;
  /** Numbers the slip and takes the goods out of the first warehouse. */
  ship(tx: TenantTx, v: ValidationScope, transferId: string): Promise<{ readonly number: string }>;
  /**
   * Goods as the receiver counted them, in base units. A line left out arrived with nothing.
   * `SEND_BACK` returns the rest to where it came from, `WRITE_OFF` records it as a loss, which
   * needs a reason on the line.
   */
  receive(
    tx: TenantTx,
    v: ValidationScope,
    request: {
      readonly transferId: string;
      readonly lines: readonly {
        readonly productId: string;
        readonly lotId: string | null;
        readonly quantity: string;
        readonly reason?: string;
      }[];
      readonly missing: 'SEND_BACK' | 'WRITE_OFF';
    },
  ): Promise<void>;
  /**
   * Stores an operation that a phone has already validated and hashed, exactly as it is, and
   * values it on the home chain at today's PMP. It never refuses for lack of stock: the goods are
   * gone. What does not add up is returned.
   */
  importOperation(
    tx: TenantTx,
    v: ValidationScope,
    operation: ImportedOperation,
  ): Promise<{ readonly anomalies: readonly StockAnomaly[] }>;
  /**
   * Ends a tour: what was counted goes back to the depot, a shortage becomes a loss, a surplus
   * an adjustment. The van then holds exactly nothing.
   */
  empty(
    tx: TenantTx,
    v: ValidationScope,
    request: {
      readonly vanWarehouseId: string;
      readonly toWarehouseId: string;
      readonly tourId: string;
      readonly counted: readonly {
        readonly productId: string;
        readonly lotId: string | null;
        readonly quantity: string;
      }[];
      /** For the loss and the adjustment. */
      readonly reason: string;
    },
  ): Promise<{
    /** Null when nothing came back. */
    readonly transferId: string | null;
    /** Signed, at cost. Negative for a shortage. */
    readonly difference: string;
  }>;
}
export interface VanTransfer {
  readonly kind: Exclude<$Enums.TransferKind, 'INTER_WAREHOUSE'>;
  readonly fromWarehouseId: string;
  readonly toWarehouseId: string;
  readonly tourId: string;
  readonly notes?: string | null;
  readonly lines: readonly {
    readonly productId: string;
    readonly packagingId: string;
    readonly lotId: string | null;
    readonly quantity: string;
  }[];
}
export interface ImportedOperation {
  /** As the phone hashed it. Its movements carry no cost. */
  readonly record: StockOperationRecord;
  readonly stamp: ChainStamp;
  /** The number the phone took from its own series. Null when a document identifies it. */
  readonly series: { readonly seriesId: string; readonly numberValue: bigint } | null;
  /** For a client return: the line that sold the goods, by the line of the avoir. */
  readonly originalLineIds?: ReadonlyMap<string, string>;
}
export interface StockAnomaly {
  readonly code: 'van_stock_negative';
  readonly warehouseId: string;
  readonly productId: string;
  readonly lotId: string | null;
  /** What the ledger now says. */
  readonly quantity: string;
}

/**
 * Returnable packaging that goes with the goods of a document. Without `packaging_deposits` every
 * call answers as if no packaging existed, so callers need no condition.
 */
export interface PackagingDeposits {
  /**
   * Replaces the deposits of a draft with those its lines call for, or with what the user typed.
   * Call it at each save and again at validation. `total` belongs in `packagingDepositTotal` and
   * in what is owed, and never in the HT or the base of the TVA.
   */
  prepare(
    tx: TenantTx,
    ctx: DossierContext,
    request: DepositRequest,
  ): Promise<{ readonly total: string; readonly items: readonly api.DocumentDeposit[] }>;
  /** What `prepare` would answer for a new sale of these lines. Writes nothing. */
  estimate(tx: TenantTx, ctx: DossierContext, lines: DepositRequest['lines']): Promise<string>;
  /**
   * At validation, before the document is frozen. Changes the partner's balance by what the
   * documents it comes from have not moved yet: an invoice of delivered goods moves nothing.
   */
  move(tx: TenantTx, v: ValidationScope, document: DepositDocument): Promise<void>;
  /** By document. One without deposits is left out. */
  read(
    tx: TenantTx,
    documentIds: readonly string[],
  ): Promise<ReadonlyMap<string, readonly api.DocumentDeposit[]>>;
}
export interface DepositDocument {
  readonly kind: 'SALE' | 'PURCHASE';
  readonly documentId: string;
  readonly partnerId: string;
  /** `CHARGE`: packaging goes with the goods. `CREDIT`: an avoir takes it back. */
  readonly direction: 'CHARGE' | 'CREDIT';
  /** The BLs or receipts that are invoiced, or the invoice that is credited. */
  readonly sourceDocumentIds?: readonly string[];
}
export interface DepositRequest extends DepositDocument {
  readonly lines: readonly {
    readonly packagingId: string | null;
    readonly packagingQuantity: string;
  }[];
  readonly chosen?:
    | readonly {
        readonly returnableId: string;
        readonly quantity: string;
        readonly unitDeposit?: string | undefined;
      }[]
    | undefined;
}
