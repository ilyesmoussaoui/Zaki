import type { CustomFieldValues } from '@zaki/contracts';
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
  readonly legalForm: $Enums.LegalForm | null;
  readonly activityLabel: string | null;
  readonly address: string | null;
  readonly addressAr: string | null;
  readonly phone: string | null;
  readonly tvaExempt: boolean;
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
  /** Names for a list. Unknown ids are left out. */
  summaries(tx: TenantTx, ids: readonly string[]): Promise<readonly PartnerSummary[]>;
  /** Ids of the partners whose name, code or identifiers match, best names first. */
  search(tx: TenantTx, text: string, limit: number): Promise<readonly string[]>;
  readonly directory: PartnerDirectory;
  readonly ledger: PartnerLedger;
}
export interface PartnerSummary {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly nameAr: string | null;
}

/**
 * Creates and changes partners for sales (clients) and purchasing (suppliers). The caller has
 * checked the permission, and records its own audit line.
 */
export interface PartnerDirectory {
  /** Without a code, takes the next one: `C00042` for a client, `F00042` for a supplier. */
  create(
    tx: TenantTx,
    ctx: DossierContext,
    role: PartnerRole,
    input: PartnerInput & { readonly legalName: string; readonly code?: string | undefined },
  ): Promise<{ id: string }>;
  /** Fields left out stay as they are. Throws `resource.version_conflict`. */
  update(
    tx: TenantTx,
    ctx: DossierContext,
    id: string,
    version: number,
    input: PartnerInput,
  ): Promise<void>;
  /** A client who becomes a supplier too, or the reverse. Repeating it changes nothing. */
  addRole(tx: TenantTx, id: string, role: PartnerRole): Promise<void>;
  /** For the whole group. Refused while money is owed, or when the partner has the other role. */
  archive(
    tx: TenantTx,
    ctx: DossierContext,
    id: string,
    version: number,
    role: PartnerRole,
  ): Promise<void>;
  addVerification(
    tx: TenantTx,
    ctx: DossierContext,
    id: string,
    input: NewVerification,
  ): Promise<Verification>;
  verifications(tx: TenantTx, id: string): Promise<readonly Verification[]>;
  addExemption(
    tx: TenantTx,
    ctx: DossierContext,
    id: string,
    input: NewExemption,
  ): Promise<{ id: string }>;
  exemptions(tx: TenantTx, id: string): Promise<readonly Exemption[]>;
}

export type PartnerRole = 'CUSTOMER' | 'SUPPLIER';
type Optional<T> = T | null | undefined;
export interface PartnerInput {
  readonly kind?: $Enums.PartnerKind | undefined;
  readonly legalName?: string | undefined;
  readonly legalNameAr?: Optional<string>;
  readonly tradeName?: Optional<string>;
  readonly legalForm?: Optional<$Enums.LegalForm>;
  readonly rc?: Optional<string>;
  readonly nif?: Optional<string>;
  readonly nis?: Optional<string>;
  readonly ai?: Optional<string>;
  readonly dgiRegistrationNo?: Optional<string>;
  readonly activityLabel?: Optional<string>;
  readonly address?: Optional<string>;
  readonly addressAr?: Optional<string>;
  readonly wilayaCode?: Optional<string>;
  readonly communeId?: Optional<string>;
  readonly phone?: Optional<string>;
  readonly whatsapp?: Optional<string>;
  readonly email?: Optional<string>;
  readonly notes?: Optional<string>;
  /** Fields the customer added. A key left out keeps its value. */
  readonly customFields?: CustomFieldValues | undefined;
  /** Replaces the whole list. */
  readonly contacts?: readonly PartnerContactInput[] | undefined;
}
export interface PartnerContactInput {
  readonly fullName: string;
  readonly jobTitle?: Optional<string>;
  readonly phone?: Optional<string>;
  readonly email?: Optional<string>;
  readonly isPrimary: boolean;
}
export interface NewVerification {
  readonly kind: $Enums.VerificationKind;
  /** Must be the number on file. */
  readonly checkedValue: string;
  readonly status: $Enums.VerificationStatus;
  readonly method: string;
  readonly proofFileId?: string | undefined;
  readonly note?: string | undefined;
}
export interface Verification {
  readonly id: string;
  readonly kind: $Enums.VerificationKind;
  readonly checkedValue: string;
  readonly status: $Enums.VerificationStatus;
  readonly checkedAt: string;
  readonly checkedBy: string | null;
  readonly method: string;
  readonly proofFileId: string | null;
  readonly note: string | null;
  /** False once the number on file has changed. */
  readonly isCurrent: boolean;
}
export interface Exemption {
  readonly id: string;
  readonly certificateNumber: string;
  readonly issuedOn: string;
  readonly validFrom: string;
  readonly validTo: string;
  readonly fileId: string | null;
}
export interface NewExemption {
  readonly certificateNumber: string;
  readonly issuedOn: string;
  readonly validFrom: string;
  readonly validTo: string;
  readonly fileId?: string | null | undefined;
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
   *
   * With `reversesId` it undoes that entry in full: `amount` must be its opposite. Allocations
   * of the entry are released first, then the two are matched, so neither stays open. An account has one `OPENING`: a
   * second one throws `resource.already_exists`.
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
      /** What was open at the end of that day, whatever was settled since. */
      readonly asOf?: string;
    },
  ): Promise<readonly OpenItem[]>;
  /** Every open item of one side, for aging lists. Oldest due date first. */
  allOpenItems(
    tx: TenantTx,
    ctx: DossierContext,
    side: $Enums.LedgerSide,
  ): Promise<readonly (OpenItem & { readonly partnerId: string })[]>;
  /** PAYMENT and REFUND entries of these payments, with what they settled. */
  paymentEntries(
    tx: TenantTx,
    ctx: Pick<DossierContext, 'tenantId' | 'dossierId'>,
    request: { readonly paymentIds: readonly string[] },
  ): Promise<readonly PaymentEntry[]>;
  /**
   * What clients settled between two dates, and what was undone, oldest first. With
   * `paymentIds`, also every match of those payments, whatever its date. The match between an
   * entry and the one that reverses it is left out.
   */
  customerMatches(
    tx: TenantTx,
    ctx: Pick<DossierContext, 'tenantId' | 'dossierId'>,
    request: {
      readonly from: string;
      readonly to: string;
      readonly paymentIds: readonly string[];
    },
  ): Promise<readonly CustomerMatch[]>;
  /** The account between two dates, both included. */
  statement(
    tx: TenantTx,
    ctx: DossierContext,
    request: {
      readonly partnerId: string;
      readonly side: $Enums.LedgerSide;
      readonly from: string;
      readonly to: string;
    },
  ): Promise<{ readonly opening: string; readonly entries: readonly StatementEntry[] }>;
}

export interface PaymentEntry {
  readonly entryId: string;
  readonly paymentId: string;
  readonly partnerId: string;
  readonly side: $Enums.LedgerSide;
  readonly amount: string;
  readonly remaining: string;
  /** The match between a payment and the entry that reverses it is left out. */
  readonly matches: readonly PaymentMatch[];
}
export interface PaymentMatch {
  readonly counterpartEntryId: string;
  /** Date of the invoice, avoir or refund on the other side. */
  readonly counterpartDate: string;
  readonly salesDocumentId: string | null;
  readonly purchaseDocumentId: string | null;
  readonly reference: string | null;
  readonly amount: string;
  readonly date: string;
  /** When the match was written: `v.now` of that validation. */
  readonly at: Date;
  /** Undone later, for example because the check bounced. */
  readonly released: boolean;
}
export interface CustomerMatch {
  readonly id: string;
  readonly date: string;
  /** Negative when this row undoes another one. */
  readonly amount: string;
  readonly reversesId: string | null;
  /** Undone later. */
  readonly released: boolean;
  /** The debt, for example a facture or a refund. */
  readonly debit: MatchSide;
  /** What settled it: a payment or an avoir. */
  readonly credit: MatchSide;
}
export interface MatchSide {
  readonly kind: LedgerKind;
  readonly salesDocumentId: string | null;
  readonly paymentId: string | null;
}
export interface StatementEntry {
  readonly id: string;
  readonly kind: LedgerKind;
  readonly date: string;
  readonly dueDate: string | null;
  readonly amount: string;
  readonly reference: string | null;
  readonly label: string | null;
  readonly salesDocumentId: string | null;
  readonly purchaseDocumentId: string | null;
  readonly paymentId: string | null;
}

/** `BL_UNINVOICED` is never written: an uninvoiced delivery is exposure, not a debt. */
export type LedgerKind = Exclude<$Enums.LedgerEntryKind, 'BL_UNINVOICED'>;
export interface NewLedgerEntry {
  readonly partnerId: string;
  readonly side: $Enums.LedgerSide;
  readonly kind: LedgerKind;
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
  readonly kind: LedgerKind;
  /** Signed like the entry. `remaining` has the same sign. */
  readonly amount: string;
  readonly remaining: string;
  readonly date: string;
  readonly dueDate: string | null;
  readonly reference: string | null;
  /** For a payment, the BL it was received with. */
  readonly salesDocumentId: string | null;
  readonly purchaseDocumentId: string | null;
  readonly paymentId: string | null;
}

/**
 * Implemented by sales and by purchasing, registered in app.ts. Runs in the same transaction
 * each time an allocation is made or undone, so a document's settled amount, the TVA on
 * services (due on payment) and commissions follow the money. An avoir is told too, when it
 * is used up by an invoice or a refund.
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
  /** The payment, or the refund of an avoir, on the other side of the allocation. */
  readonly paidByPaymentId: string | null;
}
