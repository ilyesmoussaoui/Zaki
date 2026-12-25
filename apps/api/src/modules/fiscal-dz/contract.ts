import type { LegalRuleset } from '@zaki/fiscal-engine';
import type { $Enums, TenantTx } from '../../platform/database/index.js';
import type { DossierContext, ValidationScope } from '../../platform/kernel/index.js';

/** Amounts, quantities and rates cross module borders as strings with 4 decimals. */
export interface FiscalDz {
  /** The published ruleset of that day. Throws `fiscal.ruleset_missing`: there is no fallback. */
  rulesetOn(tx: TenantTx, date: string): Promise<LegalRuleset>;
  /** The ruleset a document was made with, including a superseded one. For avoirs and reprints. */
  rulesetById(tx: TenantTx, id: string): Promise<LegalRuleset>;

  /**
   * Next number of the company's main series for that document type and the year of
   * `issueDate`. When another machine used the main series that year, before a restore or a
   * move, the numbers go on in a series named after this one: `FAC-S2-2027-000001`. Creates the series on first use. Throws `fiscal.date_regression` when
   * `issueDate` is before the last one. Call it once per document: a number taken and not
   * used makes the commit fail.
   */
  allocateNumber(tx: TenantTx, v: ValidationScope, request: NumberRequest): Promise<LegalNumber>;

  /** Closes every open series of a machine that will never write again. */
  closeSeries(tx: TenantTx, ctx: DossierContext, nodeId: string, reason: string): Promise<void>;
  /** Creates the series of an enrolled device: `BL-V03-2027-000001`. Safe to call twice. */
  openDeviceSeries(
    tx: TenantTx,
    ctx: DossierContext,
    series: {
      readonly nodeId: string;
      readonly documentType: $Enums.NumberedDocument;
      readonly fiscalYear: number;
      readonly seriesCode: string;
    },
  ): Promise<{ readonly seriesId: string; readonly prefix: string; readonly lastValue: bigint }>;
  /**
   * Takes a number that a device already printed. Throws `fiscal.number_not_next` when it
   * leaves a hole.
   */
  importNumber(
    tx: TenantTx,
    device: ValidationScope,
    taken: {
      readonly documentType: $Enums.NumberedDocument;
      readonly seriesCode: string;
      readonly issueDate: string;
      readonly numberValue: bigint;
    },
  ): Promise<LegalNumber>;

  /** One entry per document, rate and tax point. Chooses `declared_period` and `is_late`. */
  recordTax(
    tx: TenantTx,
    v: ValidationScope,
    entries: readonly NewTaxEntry[],
  ): Promise<readonly RecordedTax[]>;
  /**
   * Gives back TVA deducted on a supplier invoice that was then paid in cash above the limit
   * (fiscal-dz.md, section 5.5). `avoirIds` are the validated avoirs of that invoice, whose
   * TVA was already given back. Safe to call twice. Returns the TVA lost, `0.0000` if none.
   */
  regulariseCashPurchase(
    tx: TenantTx,
    v: ValidationScope,
    request: {
      readonly purchaseDocumentId: string;
      readonly avoirIds?: readonly string[];
      readonly paymentId: string;
      readonly paymentDate: string;
    },
  ): Promise<string>;
  /**
   * Writes the opposite of every entry of a source that is itself reversed, for example a
   * receipt entered by mistake: its stamp duty, or the TVA it made the company give back.
   * Safe to call twice.
   */
  reverseTax(
    tx: TenantTx,
    v: ValidationScope,
    request: {
      readonly source: $Enums.TaxSource;
      readonly sourceId: string;
      /** The reversing record. */
      readonly by: { readonly source: $Enums.TaxSource; readonly sourceId: string };
      readonly date: string;
      readonly document: { readonly number: string; readonly date: string } | null;
    },
  ): Promise<void>;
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

/** What was decided for one entry, in the order they were given. */
export interface RecordedTax {
  readonly sourceLineKey: string;
  readonly isDeductible: boolean;
  readonly nonDeductibleReason: $Enums.NonDeductibleReason | null;
  /** The part that counts on the return, after the yearly prorata. Zero when refused. */
  readonly deductibleAmount: string;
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
  /**
   * Purchases. Left out: this module decides from the supplier's identity, the deadline and
   * the yearly prorata. `ok: true` does not lift those checks.
   */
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
