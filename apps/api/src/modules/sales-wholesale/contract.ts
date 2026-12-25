import type { $Enums, TenantTx } from '../../platform/database/index.js';
import type { DossierContext, ValidationScope } from '../../platform/kernel/index.js';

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
