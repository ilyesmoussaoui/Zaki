import type { LegalRuleset } from '@zaki/fiscal-engine';
import type { $Enums, TenantTx } from '../../platform/database/index.js';
import type { ValidationScope } from '../../platform/kernel/index.js';

/** Amounts, quantities and rates cross module borders as strings with 4 decimals. */
export interface FiscalDz {
  /** The published ruleset of that day. Throws `fiscal.ruleset_missing`: there is no fallback. */
  rulesetOn(tx: TenantTx, date: string): Promise<LegalRuleset>;
  /** The ruleset a document was made with, including a superseded one. For avoirs and reprints. */
  rulesetById(tx: TenantTx, id: string): Promise<LegalRuleset>;

  /**
   * Next number of the company's main series for that document type and the year of
   * `issueDate`. Creates the series on first use. Throws `fiscal.date_regression` when
   * `issueDate` is before the last one. Call it once per document: a number taken and not
   * used makes the commit fail.
   */
  allocateNumber(tx: TenantTx, v: ValidationScope, request: NumberRequest): Promise<LegalNumber>;

  /** One entry per document, rate and tax point. Chooses `declared_period` and `is_late`. */
  recordTax(tx: TenantTx, v: ValidationScope, entries: readonly NewTaxEntry[]): Promise<void>;
  /**
   * Gives back TVA deducted on a supplier invoice that was then paid in cash above the limit
   * (fiscal-dz.md, section 5.5). Safe to call twice. Returns the TVA lost, `0.0000` if none.
   */
  regulariseCashPurchase(
    tx: TenantTx,
    v: ValidationScope,
    request: { purchaseDocumentId: string; paymentId: string; paymentDate: string },
  ): Promise<string>;
}

export interface NumberRequest {
  readonly documentType: $Enums.NumberedDocument;
  readonly issueDate: string;
}
export interface LegalNumber {
  readonly seriesId: string;
  readonly fiscalYear: number;
  readonly numberValue: bigint;
  /** As printed: `FAC-2027-000001`. */
  readonly number: string;
}

export interface NewTaxEntry {
  readonly kind: $Enums.TaxEntryKind;
  readonly source: $Enums.TaxSource;
  readonly sourceId: string;
  /** Distinguishes entries of one source, for example `TVA19:2027-01`. */
  readonly sourceLineKey: string;
  readonly rulesetId: string;
  readonly tvaCode: string | null;
  readonly rate: string | null;
  /** Signed: negative on an avoir. */
  readonly baseHt: string;
  readonly taxAmount: string;
  /** Delivery for goods, payment for services and stamp duty. */
  readonly taxPointDate: string;
  readonly deductible?:
    | { readonly ok: true; readonly prorataRate?: string }
    | { readonly ok: false; readonly reason: $Enums.NonDeductibleReason };
  readonly isCapitalGood?: boolean;
  readonly isWholesale?: boolean;
  readonly document: { readonly number: string; readonly date: string } | null;
  /** Identity as printed on the document, not as it is today. */
  readonly partner: TaxPartner | null;
}
export interface TaxPartner {
  readonly id: string;
  readonly name: string;
  readonly nif: string | null;
  readonly rc: string | null;
  readonly ai: string | null;
  readonly address: string | null;
  readonly dgiRegistrationNo: string | null;
}
