import type { $Enums, TenantTx } from '../../platform/database/index.js';
import type { ValidationScope } from '../../platform/kernel/index.js';

/**
 * "Validate and take payment" in one transaction. Treasury implements it. Called last, when
 * the Facture or BL is chained and its debt is posted, so the receipt can settle it.
 */
export interface SettlementPort {
  collect(tx: TenantTx, v: ValidationScope, request: CollectRequest): Promise<CollectResult>;
}

export interface CollectRequest {
  readonly partnerId: string;
  readonly salesDocumentId: string;
  /** The debt to settle. Null for a BL, whose payment stays unallocated until it is invoiced. */
  readonly debitEntryId: string | null;
  readonly parts: readonly PaymentPart[];
}
export interface PaymentPart {
  readonly mode: Exclude<$Enums.PaymentMode, 'ON_CREDIT' | 'MIXED'>;
  /** Cashbox or bank account that receives the money. */
  readonly accountId: string;
  /**
   * `DEBT` settles that much, and cash duty comes on top. `TENDERED` is the cash in hand, duty
   * included (fiscal-dz.md, section 6.4), and is only for cash.
   */
  readonly amount: { readonly kind: 'DEBT' | 'TENDERED'; readonly value: string };
  readonly reference: string | null;
  readonly instrument?: {
    readonly number: string;
    readonly bankName: string;
    readonly drawerName: string | null;
    readonly issuedOn: string;
    readonly dueDate: string;
  };
}
export interface CollectResult {
  readonly receipts: readonly {
    readonly paymentId: string;
    readonly number: string;
    readonly mode: $Enums.PaymentMode;
    /** Taken off the debt. */
    readonly settled: string;
    readonly stampDuty: string;
    /** `settled` plus `stampDuty`. */
    readonly amountDue: string;
    readonly change: string;
  }[];
}
