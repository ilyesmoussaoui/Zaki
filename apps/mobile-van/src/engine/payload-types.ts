import type { Amount, RulesetStamp } from '@zaki/fiscal-engine';
import type { PartySnapshot } from './records.js';

export interface SalesDocumentRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly dossierId: string;
  readonly type: 'BL' | 'FACTURE';
  readonly number: string;
  readonly seriesId: string;
  readonly issueDate: string;
  readonly deliveryDate: string;
  readonly dueDate: string | null;
  readonly seller: PartySnapshot;
  readonly buyerId: string;
  readonly buyer: PartySnapshot;
  readonly blAuthorization: { readonly number: string; readonly date: string } | null;
  readonly transport: {
    readonly driverName: string;
    readonly driverIdNumber: string | null;
    readonly vehiclePlate: string;
  };
  readonly lines: readonly {
    readonly id: string;
    readonly lineNo: number;
    readonly productId: string;
    readonly sku: string;
    readonly label: string;
    readonly labelAr: string | null;
    readonly packagingId: string;
    readonly packagingLabel: string;
    readonly packagingQuantity: Amount;
    readonly quantity: Amount;
    readonly unitPriceHt: Amount;
    readonly discountRate: Amount;
    readonly isFree: boolean;
    readonly priceListItemId: string | null;
    readonly promotionId: string | null;
    readonly tvaCode: string;
    readonly tvaRate: Amount;
    readonly ht: Amount;
  }[];
  readonly taxes: readonly {
    readonly tvaCode: string;
    readonly rate: Amount;
    readonly base: Amount;
    readonly tva: Amount;
  }[];
  readonly totalHt: Amount;
  readonly totalTva: Amount;
  readonly totalTtc: Amount;
  readonly paymentTermDays: number;
  readonly ruleset: RulesetStamp;
  readonly userId: string;
}

export interface StockOperationRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly dossierId: string;
  readonly type: 'SALE_ISSUE' | 'SALE_RETURN' | 'INVENTORY_COUNT';
  readonly number: string;
  readonly operationDate: string;
  readonly warehouseId: string;
  readonly salesDocumentId: string | null;
  readonly reason: string | null;
  readonly movements: readonly {
    readonly id: string;
    readonly lineNo: number;
    readonly productId: string;
    readonly lotId: string | null;
    readonly packagingId: string | null;
    readonly packagingQuantity: Amount | null;
    /** Base units, negative when goods leave the van. */
    readonly quantity: Amount;
  }[];
  readonly userId: string;
}
