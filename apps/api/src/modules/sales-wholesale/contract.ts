import type { api } from '@zaki/contracts';
import type { SalesDocumentRecord } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import type { $Enums, TenantTx } from '../../platform/database/index.js';
import type { DossierContext, ValidationScope } from '../../platform/kernel/index.js';
import type { ChainStamp } from '../audit-isca/index.js';

/** What sales offers to treasury, vans and reports. */
export interface Sales {
  /** A check came back unpaid: the client is marked until someone clears it. */
  flagBouncedCheck(
    tx: TenantTx,
    v: ValidationScope,
    request: { readonly partnerId: string; readonly instrumentId: string },
  ): Promise<void>;
  /**
   * Factures and avoirs for a daily closing, by position in the chain. Dates would miss or
   * count twice a document entered late.
   */
  totalsBetween(
    tx: TenantTx,
    ctx: DossierContext,
    range: {
      readonly chainId: string;
      readonly afterSequenceNo: bigint;
      readonly throughSequenceNo: bigint;
    },
  ): Promise<SalesTotals>;
}

export interface SalesTotals {
  readonly salesCount: number;
  readonly avoirCount: number;
  /** Factures only. Avoirs are reported beside them, as positive amounts. */
  readonly salesHt: string;
  readonly salesTva: string;
  readonly salesTtc: string;
  readonly avoirHt: string;
  readonly avoirTva: string;
  readonly avoirTtc: string;
  /** Net of avoirs. */
  readonly byRate: readonly {
    readonly tvaCode: string;
    readonly rate: string;
    readonly baseHt: string;
    readonly tva: string;
  }[];
  readonly numbers: readonly {
    readonly documentType: $Enums.NumberedDocument;
    readonly first: string;
    readonly last: string;
  }[];
}

/** What sales offers to the synchronisation of vans. */
export interface VanSales {
  /**
   * Saves a BL or Facture that a van already numbered, hashed and handed over, with its debt,
   * exposure and taxes. It has happened, so no business rule refuses it: what the office would
   * have stopped is returned for someone to look at. Goods and money are not touched: import
   * the stock operation and the receipt after it. `device` comes from `auditIsca.deviceScope`,
   * and `stamp` from `auditIsca.importEntry`.
   */
  importValidated(
    tx: TenantTx,
    device: ValidationScope,
    record: SalesDocumentRecord,
    stamp: ChainStamp,
  ): Promise<{ readonly anomalies: readonly SaleAnomaly[] }>;
  /** A van does not know costs. Call it once the office has costed the goods it sold. */
  recordCosts(
    tx: TenantTx,
    v: ValidationScope,
    request: {
      readonly salesDocumentId: string;
      readonly lines: readonly { readonly salesLineId: string; readonly unitCost: string }[];
    },
  ): Promise<void>;
}

export type SaleAnomaly =
  | { readonly code: 'CREDIT_LIMIT_EXCEEDED'; readonly limit: string; readonly exposure: string }
  | { readonly code: 'CLIENT_BLOCKED'; readonly reason: string | null }
  /** The client has no terms in this company. */
  | { readonly code: 'CLIENT_WITHOUT_ACCOUNT' }
  /** The van used other legal rates than the ones published for that day. */
  | { readonly code: 'RULESET_DIFFERS'; readonly expected: string; readonly found: string };

/**
 * A client ordering for itself, without a user of the company. Every call is bound to one client:
 * a document of anyone else does not exist here.
 */
export interface OrderDesk {
  /** Null when the client is unknown in this company. */
  client(tx: TenantTx, d: DossierContext, clientId: string): Promise<DeskClient | null>;
  /**
   * What an order of these goods would come to today, by the same steps as the order itself.
   * Products must be on sale, in packagings they have and quantities that can be counted.
   */
  price(
    tx: TenantTx,
    d: DossierContext,
    clientId: string,
    lines: readonly DeskGoods[],
  ): Promise<DeskPrices>;
  /** A BC in draft for someone in the office to confirm. The caller refuses blocked clients. */
  place(tx: TenantTx, d: DossierContext, order: NewDeskOrder): Promise<string>;
  /** False when the office was faster, or when it is not an order of this client's portal. */
  withdraw(
    tx: TenantTx,
    d: DossierContext,
    request: { readonly clientId: string; readonly orderId: string; readonly reason: string },
  ): Promise<boolean>;
  /** Confirmed orders, and those the client sent itself. Latest first. */
  orders(
    tx: TenantTx,
    d: DossierContext,
    clientId: string,
    page: DeskPage,
  ): Promise<{ readonly items: readonly DeskOrderSummary[]; readonly hasMore: boolean }>;
  order(
    tx: TenantTx,
    d: DossierContext,
    clientId: string,
    orderId: string,
  ): Promise<DeskOrder | null>;
  /** For the office: what came in through the portal, of every client. */
  received(
    tx: TenantTx,
    d: DossierContext,
    page: {
      /** Waiting ones come oldest first, all of them latest first. */
      readonly isWaiting: boolean;
      readonly after?: string | undefined;
      readonly limit: number;
    },
  ): Promise<{ readonly items: readonly ReceivedOrder[]; readonly hasMore: boolean }>;
  waiting(tx: TenantTx, d: DossierContext): Promise<number>;
  /** Products this client buys most often, best first. */
  usualProducts(
    tx: TenantTx,
    d: DossierContext,
    clientId: string,
    request: { readonly since: string; readonly limit: number },
  ): Promise<string[]>;

  account(tx: TenantTx, d: DossierContext, clientId: string): Promise<DeskAccount>;
  statement(
    tx: TenantTx,
    d: DossierContext,
    clientId: string,
    period: { from: string; to: string },
  ): Promise<z.input<typeof api.clients.statement.response>>;
  /** Factures and avoirs, latest first. */
  invoices(
    tx: TenantTx,
    d: DossierContext,
    clientId: string,
    page: DeskPage,
  ): Promise<{ readonly items: readonly DeskInvoice[]; readonly hasMore: boolean }>;
  /** Whether this Facture or avoir was made out to this client. */
  hasInvoice(tx: TenantTx, d: DossierContext, clientId: string, id: string): Promise<boolean>;
}
export interface DeskPage {
  readonly after?: readonly [date: string, id: string] | undefined;
  readonly limit: number;
}
export interface DeskClient {
  readonly name: string;
  readonly nameAr: string | null;
  readonly address: string | null;
  readonly priceTierId: string | null;
  readonly isBlocked: boolean;
  readonly isArchived: boolean;
  /** A percentage, as this client is charged today. */
  readonly tvaRateOf: (tvaCode: string) => string;
}
export interface DeskGoods {
  readonly productId: string;
  readonly packagingId: string;
  /** Number of packagings. */
  readonly quantity: string;
}
export interface DeskPrices {
  /** One for each line asked, in their order. */
  readonly lines: readonly {
    /** Null: no price is set, so it cannot be ordered here. */
    readonly unitPriceHt: string | null;
    readonly discountRate: string;
    readonly lineHt: string | null;
    /** Bonus goods this line earns. */
    readonly free: readonly DeskLine[];
  }[];
  readonly totals: DeskTotals;
}
export interface DeskTotals {
  readonly ht: string;
  readonly tva: string;
  readonly ttc: string;
  /** Returnable crates and bottles, on top of the TTC. */
  readonly deposits: string;
}
export interface DeskLine {
  readonly productId: string;
  readonly packagingId: string;
  readonly name: string;
  readonly nameAr: string | null;
  readonly packaging: string;
  readonly packagingAr: string | null;
  readonly quantity: string;
}
export interface NewDeskOrder {
  readonly clientId: string;
  readonly lines: readonly DeskGoods[];
  readonly customerOrderRef: string | null;
  readonly deliveryAddress: string | null;
  readonly notes: string | null;
}
export interface DeskOrderSummary {
  readonly id: string;
  readonly status: $Enums.DocumentStatus;
  readonly fulfilment: $Enums.FulfilmentStatus;
  readonly isFromPortal: boolean;
  readonly number: string | null;
  readonly draftRef: string | null;
  readonly date: string;
  readonly lineCount: number;
  readonly totalTtc: string;
}
export interface ReceivedOrder extends Omit<DeskOrderSummary, 'isFromPortal'> {
  readonly clientId: string;
  readonly clientName: string;
  readonly clientNameAr: string | null;
  readonly version: number;
}
export interface DeskOrder extends DeskOrderSummary {
  readonly customerOrderRef: string | null;
  readonly deliveryAddress: string | null;
  readonly notes: string | null;
  readonly discardReason: string | null;
  readonly lines: readonly (DeskLine & {
    readonly isFree: boolean;
    readonly unitPriceHt: string;
    readonly discountRate: string;
    readonly lineHt: string;
    /** In this packaging. */
    readonly delivered: string;
  })[];
  readonly totals: DeskTotals;
  readonly deliveries: readonly { readonly number: string; readonly date: string }[];
}
export interface DeskAccount {
  readonly exposure: z.input<typeof api.exposure>;
  readonly overdue: string;
  readonly open: z.input<typeof api.clients.openItems.response>['items'];
}
export interface DeskInvoice {
  readonly id: string;
  readonly type: 'FACTURE' | 'AVOIR';
  readonly number: string;
  readonly date: string;
  readonly dueDate: string | null;
  /** TTC and deposits. */
  readonly amount: string;
  /** To pay for a Facture, to use for an avoir. */
  readonly left: string;
  readonly isCancelled: boolean;
}
