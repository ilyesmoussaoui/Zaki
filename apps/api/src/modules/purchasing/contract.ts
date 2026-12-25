import type { TenantTx } from '../../platform/database/index.js';
import type { ValidationScope } from '../../platform/kernel/index.js';

/**
 * Supplier invoices that another module has worked out. They are numbered, hashed, owed and
 * announced like any other, in dinars. Amounts are strings with 4 decimals.
 */
export interface Purchases {
  /**
   * Goods invoiced in another currency, received now at the landed cost given. The debt is the
   * price of the goods. Foreign invoices carry no TVA: customs collects it.
   */
  receiveImport(tx: TenantTx, v: ValidationScope, invoice: ImportedGoods): Promise<PostedPurchase>;
  /** Changes the cost of goods received by `receiveImport`. Returns the part already sold. */
  carryImportCost(
    tx: TenantTx,
    v: ValidationScope,
    request: {
      readonly purchaseDocumentId: string;
      readonly reason: string;
      readonly lines: readonly {
        readonly productId: string;
        readonly quantity: string;
        /** Signed. */
        readonly amount: string;
      }[];
    },
  ): Promise<{ readonly onSoldGoods: string }>;
  /** A customs declaration, or the invoice of a third party, whose lines are all charges. */
  recordImportCharges(
    tx: TenantTx,
    v: ValidationScope,
    invoice: ImportedCharges,
  ): Promise<PostedCharges>;
  /** A full avoir. The debt and the TVA are undone, whatever was paid stays with the supplier. */
  cancelImportCharges(
    tx: TenantTx,
    v: ValidationScope,
    request: ImportAccounts & {
      readonly purchaseDocumentId: string;
      readonly reason: string;
      readonly proof: ImportedCharges['proof'];
    },
  ): Promise<PostedPurchase>;
}

interface ImportedDocument {
  readonly importFileId: string;
  readonly supplierId: string;
  /** As printed on the paper. One supplier never uses a number twice. */
  readonly supplierNumber: string;
  readonly supplierDate: string;
  /** The supplier's payment term when null. */
  readonly dueDate: string | null;
}
export interface ImportedGoods extends ImportedDocument {
  readonly warehouseId: string;
  readonly lines: readonly {
    readonly productId: string;
    readonly packagingId: string | null;
    readonly description: string;
    readonly packagingQuantity: string;
    /** In base units. */
    readonly quantity: string;
    /** Price of the whole line in dinars, without the charges. */
    readonly amount: string;
    /** Of one base unit, charges included. */
    readonly landedUnitCost: string;
    readonly lot: {
      readonly number: string;
      readonly manufacturedOn: string | null;
      readonly expiresOn: string | null;
    } | null;
  }[];
}
export interface ImportAccounts {
  /** SCF account of each charge, in order. Null leaves the choice to accounting. */
  readonly accountCodes: readonly (string | null)[];
  /** Account of what enters the cost of the goods. */
  readonly costAccountCode: string;
}
export interface ImportedCharges extends ImportedDocument, ImportAccounts {
  readonly charges: readonly {
    readonly description: string;
    readonly amount: string;
    readonly tvaCode: string;
  }[];
  readonly taxes: readonly {
    readonly tvaCode: string;
    readonly baseHt: string;
    readonly tvaAmount: string;
  }[];
  /** `CUSTOMS`: the declaration proves the TVA, without the NIF that an invoice needs. */
  readonly proof: 'INVOICE' | 'CUSTOMS';
}
export interface PostedPurchase {
  readonly id: string;
  readonly number: string;
}
export interface PostedCharges extends PostedPurchase {
  /**
   * TVA that the law makes a cost, because of what the company sells or of its prorata. TVA lost
   * to a missing NIF or a missed deadline is not here: it is an expense, not a cost of the goods.
   */
  readonly tvaInCost: string;
}
