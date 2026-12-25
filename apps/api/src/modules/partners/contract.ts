import type { $Enums, TenantTx } from '../../platform/database/index.js';
import type { DossierContext, ValidationScope } from '../../platform/kernel/index.js';

/** Identity as a document prints and hashes it. */
export interface PartnerIdentity {
  readonly id: string;
  readonly code: string;
  readonly kind: $Enums.PartnerKind;
  readonly isCustomer: boolean;
  readonly isSupplier: boolean;
  readonly legalName: string;
  readonly legalNameAr: string | null;
  readonly rc: string | null;
  readonly nif: string | null;
  readonly nis: string | null;
  readonly ai: string | null;
  readonly dgiRegistrationNo: string | null;
  readonly address: string | null;
  readonly addressAr: string | null;
  readonly archived: boolean;
}

export interface Partners {
  identity(tx: TenantTx, partnerId: string): Promise<PartnerIdentity>;
  /** The certificate that allows a sale without TVA that day, or null. */
  exemptionOn(
    tx: TenantTx,
    partnerId: string,
    date: string,
  ): Promise<{ readonly id: string; readonly certificateNumber: string } | null>;
  /** Code and name for lists. Unknown ids are absent. */
  summaries(tx: TenantTx, partnerIds: readonly string[]): Promise<readonly PartnerSummary[]>;
  /** Ids of partners whose code or name contains the text, for the search box of other lists. */
  search(tx: TenantTx, text: string, limit: number): Promise<readonly string[]>;
  readonly ledger: PartnerLedger;
}

export interface PartnerSummary {
  readonly id: string;
  readonly code: string;
  readonly name: string;
}

/**
 * What clients owe the company (`CUSTOMER`) and what it owes its suppliers (`SUPPLIER`).
 * Rows are never changed: a bounced check or a mistake adds opposite rows. Only this module
 * writes the ledger, the allocations and the balances.
 */
export interface PartnerLedger {
  /**
   * `amount` is signed: positive increases the debt (an invoice, a refund), negative reduces
   * it (an avoir, a payment). Updates the balance in the same transaction.
   */
  post(tx: TenantTx, v: ValidationScope, entry: NewLedgerEntry): Promise<{ entryId: string }>;

  /** Settles debts with a credit. Refuses more than is left on either side. */
  allocate(
    tx: TenantTx,
    v: ValidationScope,
    request: {
      readonly creditEntryId: string;
      readonly date: string;
      readonly to: readonly { readonly debitEntryId: string; readonly amount: string }[];
    },
  ): Promise<void>;
  /** Undoes every allocation of a credit, so each debt is open again with its own due date. */
  releaseAllocations(
    tx: TenantTx,
    v: ValidationScope,
    request: { readonly creditEntryId: string; readonly date: string },
  ): Promise<void>;

  /** Exposure that is not a debt yet. Deltas are signed. */
  adjustExposure(
    tx: TenantTx,
    v: ValidationScope,
    request: {
      readonly partnerId: string;
      readonly side: $Enums.LedgerSide;
      readonly uninvoicedDeliveries?: string;
      readonly checksInPortfolio?: string;
    },
  ): Promise<void>;
  /** Inside a validation the figures cannot move until commit. */
  balance(
    tx: TenantTx,
    ctx: DossierContext,
    partner: { readonly partnerId: string; readonly side: $Enums.LedgerSide },
  ): Promise<PartnerBalanceView>;
  /** Oldest due date first. Filters narrow the list. */
  openItems(
    tx: TenantTx,
    ctx: DossierContext,
    filter: {
      readonly partnerId: string;
      readonly side: $Enums.LedgerSide;
      readonly entryIds?: readonly string[];
      readonly documentIds?: readonly string[];
    },
  ): Promise<readonly OpenItem[]>;
  /** The entries posted with these payments, oldest first, and what each was matched to. */
  paymentEntries(
    tx: TenantTx,
    ctx: Pick<DossierContext, 'tenantId' | 'dossierId'>,
    filter: { readonly paymentIds: readonly string[] },
  ): Promise<readonly PaymentEntry[]>;
}

export interface PaymentEntry {
  readonly entryId: string;
  readonly paymentId: string;
  readonly partnerId: string;
  readonly side: $Enums.LedgerSide;
  readonly kind: $Enums.LedgerEntryKind;
  readonly reversesId: string | null;
  /** Signed like the entry. `remaining` has the same sign. */
  readonly amount: string;
  readonly remaining: string;
  readonly matches: readonly LedgerMatch[];
}
export interface LedgerMatch {
  readonly counterpartEntryId: string;
  readonly salesDocumentId: string | null;
  readonly purchaseDocumentId: string | null;
  readonly reference: string | null;
  readonly amount: string;
  readonly date: string;
  /** `now` of the validation that wrote it. */
  readonly at: Date;
  /** Undone later. The opposite rows themselves are not listed. */
  readonly released: boolean;
}

export interface NewLedgerEntry {
  readonly partnerId: string;
  readonly side: $Enums.LedgerSide;
  readonly kind: $Enums.LedgerEntryKind;
  readonly amount: string;
  readonly date: string;
  readonly dueDate: string | null;
  readonly reference: string | null;
  readonly label: string | null;
  readonly salesDocumentId?: string;
  readonly purchaseDocumentId?: string;
  readonly paymentId?: string;
  readonly instrumentId?: string;
  readonly reversesId?: string;
}
export interface PartnerBalanceView {
  /** Unpaid documents minus unallocated payments. */
  readonly balance: string;
  readonly uninvoicedDeliveries: string;
  readonly checksInPortfolio: string;
  /** The three together: what is compared with the credit limit. */
  readonly exposure: string;
  readonly oldestDueDate: string | null;
}
export interface OpenItem {
  readonly entryId: string;
  readonly kind: $Enums.LedgerEntryKind;
  /** Signed like the entry. `remaining` has the same sign. */
  readonly amount: string;
  readonly remaining: string;
  readonly date: string;
  readonly dueDate: string | null;
  readonly reference: string | null;
  readonly salesDocumentId: string | null;
  readonly purchaseDocumentId: string | null;
}

/**
 * Implemented by sales and by purchasing, registered in app.ts. Runs in the same transaction
 * each time an allocation is made or undone, so a document's settled amount, the TVA on
 * services (due on payment) and commissions follow the money.
 */
export interface SettlementListener {
  settlementChanged(tx: TenantTx, v: ValidationScope, change: SettlementChange): Promise<void>;
}
export interface SettlementChange {
  readonly side: $Enums.LedgerSide;
  readonly documentId: string;
  readonly allocationId: string;
  readonly date: string;
  /** Signed: negative when an allocation is undone. */
  readonly amount: string;
  /** Total settled on the document after this change. Avoirs count as well as payments. */
  readonly settledTotal: string;
  readonly paidByPaymentId: string | null;
}
