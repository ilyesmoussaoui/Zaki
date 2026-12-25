import type { SalesDocumentRecord } from '@zaki/fiscal-engine';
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
