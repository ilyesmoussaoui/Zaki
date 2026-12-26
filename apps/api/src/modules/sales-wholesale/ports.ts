import type { $Enums, Database, TenantTx } from '../../platform/database/index.js';
import type { DossierContext, ValidationScope } from '../../platform/kernel/index.js';
import type { AuditIsca } from '../audit-isca/index.js';
import type { Catalog } from '../catalog-colisage/index.js';
import type { FiscalDz } from '../fiscal-dz/index.js';
import type { Inventory, PackagingDeposits } from '../inventory/index.js';
import type { Partners } from '../partners/index.js';

export interface SalesDeps {
  readonly db: Database;
  readonly partners: Partners;
  readonly catalog: Catalog;
  readonly inventory: Inventory;
  /** Returnable crates and bottles. Answers zero while `packaging_deposits` is off. */
  readonly deposits: PackagingDeposits;
  readonly fiscal: FiscalDz;
  readonly audit: AuditIsca;
  readonly quota: InvoiceQuotaPort;
  /** Absent until treasury is plugged in: a sale is then validated without a payment. */
  readonly settlement?: SettlementPort;
}

/** `max_monthly_invoices`. Implemented in app.ts with the entitlements module. */
export interface InvoiceQuotaPort {
  take(tx: TenantTx, ctx: DossierContext, date: string): Promise<void>;
  /** For an invoice that already exists on paper, such as one from a van. Never refuses. */
  record(tx: TenantTx, ctx: DossierContext, date: string): Promise<void>;
}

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
  /** The debt to settle. Null for a BL, whose payment waits for its invoice (`prepayments.ts`). */
  readonly debitEntryId: string | null;
  readonly parts: readonly PaymentPart[];
}
export interface PaymentPart {
  readonly mode: Exclude<$Enums.PaymentMode, 'ON_CREDIT' | 'MIXED'>;
  /** Cashbox or bank account that receives the money. Null for a check kept in the portfolio. */
  readonly accountId: string | null;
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
    readonly drawerRib: string | null;
    readonly issuedOn: string;
    readonly dueDate: string;
    readonly scanFileId: string | null;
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
