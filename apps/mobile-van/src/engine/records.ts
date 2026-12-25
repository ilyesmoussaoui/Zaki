import type { ChainLink, LegalParty, TourSections, VanDocumentType } from '@zaki/contracts';
import type { UnsignedEnvelope } from '@zaki/sync-protocol';

/** What the device stores. Amounts and quantities are decimal strings with 4 decimals. */

export interface SectionRow {
  readonly name: keyof TourSections;
  readonly hash: string;
  readonly data: unknown;
}

export interface SeriesState {
  readonly lastValue: string;
  readonly lastIssueDate: string | null;
}

export interface CashState {
  readonly balance: string;
  /** Counted at the last closing. */
  readonly opening: string;
  readonly lastClosedOn: string | null;
  readonly zNumber: string;
  readonly cumulativeSalesTtc: string;
  /** Position in the chain after the last closing. */
  readonly closedThrough: string;
}

export type TourPhase = 'OPEN' | 'RETURNED';

/**
 * Everything that must move together: position in the queue, head of the chain, counters, cash.
 * One row, rewritten in the transaction of each action, so a phone that dies in the middle of a
 * sale restarts either before it or after it.
 */
export interface DeviceState {
  readonly key: 'device';
  readonly nodeSeq: string;
  readonly acknowledged: string;
  readonly head: { readonly chainId: string; readonly sequenceNo: string; readonly recordHash: string };
  /** Time never goes back, whatever the phone's clock does. */
  readonly lastInstant: string;
  readonly series: Readonly<Record<string, SeriesState>>;
  readonly cash: CashState;
  readonly tourId: string | null;
  readonly phase: TourPhase | null;
}

export interface StockRow {
  readonly key: string;
  readonly tourId: string;
  readonly productId: string;
  readonly lotId: string | null;
  readonly lotNumber: string | null;
  readonly expiryDate: string | null;
  readonly loaded: string;
  readonly sold: string;
  readonly free: string;
  /** Back from clients, fit for sale. */
  readonly returned: string;
  /** Back from clients, not to be sold again. */
  readonly damaged: string;
  /** Can be sold: loaded − sold − free + returned. */
  readonly onHand: string;
}

export type VisitOutcome =
  | 'PENDING'
  | 'SALE'
  | 'COLLECTION_ONLY'
  | 'NO_SALE'
  | 'CLOSED_SHOP'
  | 'SKIPPED';

export interface GeoPoint {
  readonly latitude: string;
  readonly longitude: string;
  /** Whole metres. */
  readonly accuracy: string;
  readonly at: string;
}

export interface VisitRow {
  readonly id: string;
  readonly tourId: string;
  readonly clientId: string;
  readonly position: number;
  readonly outcome: VisitOutcome;
  readonly arrivedAt: string | null;
  readonly leftAt: string | null;
  readonly gps: GeoPoint | null;
  readonly reason: string | null;
  /** Sold and collected during this visit. */
  readonly soldTtc: string;
  readonly collected: string;
}

/** What a client owes, kept current between two synchronisations. */
export interface ClientStateRow {
  readonly clientId: string;
  /** Invoices and BLs, less payments. */
  readonly owed: string;
  readonly pendingInstruments: string;
  /** What is left on each open item. */
  readonly remaining: Readonly<Record<string, string>>;
}

export interface CashRow {
  readonly id: string;
  readonly sequenceNo: string;
  readonly businessDate: string;
  readonly kind: string;
  readonly direction: 'IN' | 'OUT';
  readonly method: string;
  readonly amount: string;
  readonly stampDuty: string;
  readonly balanceAfter: string | null;
  readonly closingId: string | null;
}

export type JournalKind =
  | 'BL'
  | 'FACTURE'
  | 'RECEIPT'
  | 'RETURN'
  | 'EXPENSE'
  | 'LOADING'
  | 'DAY_CLOSING'
  | 'TOUR_CLOSING';

export interface SalesFigures {
  readonly ht: string;
  readonly tva: string;
  readonly ttc: string;
  readonly byRate: readonly {
    readonly tvaCode: string;
    readonly rate: string;
    readonly base: string;
    readonly tva: string;
  }[];
}

/** One line of the day, with everything needed to print it again. */
export interface JournalRow {
  readonly id: string;
  readonly tourId: string;
  readonly nodeSeq: string;
  readonly kind: JournalKind;
  readonly documentType: VanDocumentType | null;
  readonly number: string | null;
  readonly clientId: string | null;
  readonly at: string;
  readonly businessDate: string;
  /** Figure shown in the list. */
  readonly amount: string;
  readonly method: string | null;
  readonly sales: SalesFigures | null;
  readonly proof: Pick<ChainLink, 'sequenceNo' | 'recordHash'> | null;
  /** Input of the print engine. Null when there is nothing to print. */
  readonly print: unknown;
  readonly printed: number;
}

export interface OutboxRow {
  /** Padded, so the key sorts like the number. */
  readonly key: string;
  readonly nodeSeq: string;
  readonly tourId: string;
  readonly envelope: UnsignedEnvelope;
  /** Added right after the action. The content cannot change in between. */
  readonly signatures: { readonly envelope: string; readonly records: readonly string[] } | null;
}

export interface CartLine {
  readonly productId: string;
  readonly packagingId: string;
  /** Number of packagings, as typed. */
  readonly quantity: string;
}
/** Kept on disk while the driver types, so a call or a flat battery loses nothing. */
export interface DraftRow {
  /** Also the id of the document it becomes, which is why a double tap sells once. */
  readonly id: string;
  readonly visitId: string;
  readonly lines: readonly CartLine[];
}

export interface IdentityRow {
  readonly key: 'identity';
  readonly tenantId: string;
  readonly nodeId: string;
  readonly code: string;
  readonly companyName: string;
  readonly keys: CryptoKeyPair;
  readonly pin: { readonly salt: string; readonly hash: string };
  /** Server time minus phone time, in milliseconds, at the last contact. */
  readonly clockOffsetMs: number;
  readonly lastSyncAt: string | null;
}

export const partyOf = (p: LegalParty) => ({
  legalName: p.legalName,
  legalNameAr: p.legalNameAr,
  legalForm: p.legalForm,
  activity: p.activity,
  address: p.address ?? '',
  addressAr: p.addressAr,
  rc: p.rc,
  nif: p.nif,
  nis: p.nis,
  ai: p.ai,
  shareCapital: p.shareCapital,
  phone: p.phone,
  bankAccount: null,
});
export type PartySnapshot = ReturnType<typeof partyOf>;
