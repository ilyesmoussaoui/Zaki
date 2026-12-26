import type { api } from '@zaki/contracts';
import type { DailyClosingRecord, TreasuryTransactionRecord } from '@zaki/fiscal-engine';
import type { TenantTx } from '../../platform/database/index.js';
import type { z } from 'zod';
import type {
  DossierContext,
  TenantContext,
  ValidationScope,
} from '../../platform/kernel/index.js';
import type { ChainStamp } from '../audit-isca/index.js';
import type { PaymentPart, SettlementPort } from '../sales-wholesale/index.js';

/** When money really came in. For commissions, which are earned on it. */
export interface Collections {
  /**
   * The day each payment became money: its date, or for a client's check the day the bank paid
   * it or the day it was endorsed. Null while the check is held or after it was refused.
   */
  collectedOn(
    tx: TenantTx,
    ctx: Pick<DossierContext, 'tenantId' | 'dossierId'>,
    paymentIds: readonly string[],
  ): Promise<ReadonlyMap<string, string | null>>;
  /** Payments whose check became money between two dates, both included. */
  checksCollected(
    tx: TenantTx,
    ctx: Pick<DossierContext, 'tenantId' | 'dossierId'>,
    period: { readonly from: string; readonly to: string },
  ): Promise<readonly string[]>;
  /** Those that were undone. */
  reversedPayments(
    tx: TenantTx,
    ctx: Pick<DossierContext, 'tenantId' | 'dossierId'>,
    paymentIds: readonly string[],
  ): Promise<ReadonlySet<string>>;
  /** Records and pays an expense, as the expenses screen does. */
  payExpense(
    tx: TenantTx,
    ctx: TenantContext,
    expense: z.output<typeof api.expenses.create.body>,
  ): Promise<{ readonly paymentId: string }>;
}

/** What treasury offers to sales and to vans. */
export interface Treasury extends SettlementPort {
  /**
   * What `collect` will charge for the same parts. Shown before the document is validated,
   * because cash bears stamp duty on top of the debt.
   */
  quoteStamp(
    tx: TenantTx,
    ctx: DossierContext,
    parts: readonly PaymentPart[],
  ): Promise<readonly StampQuote[]>;

  /** Creates the check portfolio when the company has none yet. */
  ensureCheckPortfolio(
    tx: TenantTx,
    v: ValidationScope,
  ): Promise<{ readonly id: string; readonly code: string }>;
  /** The float given to a van before its tour, and the cash it hands in afterwards. */
  moveCash(
    tx: TenantTx,
    v: ValidationScope,
    transfer: {
      readonly fromAccountId: string;
      readonly toAccountId: string;
      readonly amount: string;
      readonly reference: string | null;
      readonly label: string;
    },
  ): Promise<{ readonly transferId: string }>;
  /**
   * Brings a van's cashbox to what the office counted in it, with one `CASH_DIFFERENCE` movement.
   * Only once the van can send nothing more. A count is a fact, so its amount is never refused.
   * The caller asks for the reason and keeps it, unless the difference `isRounding`.
   */
  recordCount(
    tx: TenantTx,
    v: ValidationScope,
    count: {
      readonly accountId: string;
      readonly counted: string;
      readonly reference: string | null;
      /** Follows "Arrondi" or "Écart" in the label of the movement. */
      readonly label: string;
    },
  ): Promise<{
    /** Negative when cash is missing. */ readonly difference: string;
    readonly isRounding: boolean;
  }>;

  /**
   * Saves a movement that a van already hashed, with its payment, ledger entry, check, expense
   * and tax. It has happened, so it is never refused for what it says: what does not fit is
   * returned as an anomaly for someone to look at. `device` comes from
   * `auditIsca.deviceScope`, and `stamp` from `auditIsca.importEntry`.
   */
  importTransaction(
    tx: TenantTx,
    device: ValidationScope,
    record: TreasuryTransactionRecord,
    stamp: ChainStamp,
    details: VanDetails,
  ): Promise<{ readonly anomalies: readonly VanAnomaly[] }>;
  /** Saves the closing of a van's cashbox. Import its movements first. */
  importClosing(
    tx: TenantTx,
    device: ValidationScope,
    record: DailyClosingRecord,
    stamp: ChainStamp,
  ): Promise<{ readonly anomalies: readonly VanAnomaly[] }>;
}

export interface StampQuote {
  readonly mode: api.PaymentMethod;
  readonly settled: string;
  readonly stampDuty: string;
  readonly amountDue: string;
  readonly change: string;
}

/** What the office needs and the hash does not cover. */
export interface VanDetails {
  readonly tourId: string;
  readonly salesRepId: string | null;
  /** Of the receipt or voucher. Null for a movement without a number. */
  readonly number: { readonly seriesCode: string; readonly value: bigint } | null;
  /**
   * What the client wanted to settle, by document: a van does not know the entries of the
   * office ledger. `allocations` in the hashed record are kept as they are.
   */
  readonly settles: readonly { readonly salesDocumentId: string; readonly amount: string }[];
  /** The BL it was received with: no debt yet, so its money waits for the invoice. */
  readonly deliveryId?: string;
  readonly check: {
    readonly issuedOn: string;
    readonly drawerName: string | null;
    readonly drawerRib: string | null;
  } | null;
  readonly expense: {
    readonly categoryId: string;
    readonly amountHt: string;
    readonly tvaCode: string | null;
    readonly tvaAmount: string;
  } | null;
}

export type VanAnomaly =
  /** The movement starts from another balance than the one we hold. */
  | { readonly code: 'BALANCE_DIFFERS'; readonly expected: string; readonly found: string }
  /** The invoice was already paid. The rest stays as an advance. */
  | { readonly code: 'PARTLY_UNALLOCATED'; readonly amount: string }
  | { readonly code: 'STAMP_DIFFERS'; readonly expected: string; readonly found: string }
  /** The van used other legal rates than the ones published for that day. */
  | { readonly code: 'RULESET_DIFFERS'; readonly expected: string; readonly found: string };
