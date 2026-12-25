import { canonicalize, sha256Hex } from './canonical.js';
import { D, FiscalError, toAmount, type Decimal } from './decimal.js';

/** One complete set of legal rates for one period. Amounts and rates are decimal strings. */
export interface RulesetContent {
  readonly tvaRates: readonly {
    code: string;
    rate: string;
    isExempt: boolean;
    legalMentionFr: string | null;
    legalMentionAr: string | null;
  }[];
  readonly stampBrackets: readonly {
    lowerExclusive: string;
    upperInclusive: string | null;
    dutyPerTranche: string;
  }[];
  readonly irgBrackets: readonly {
    lowerExclusive: string;
    upperInclusive: string | null;
    rate: string;
  }[];
  readonly contributionRates: readonly {
    scheme: string;
    payer: 'EMPLOYEE' | 'EMPLOYER';
    rate: string;
    baseCode: string;
  }[];
  readonly paymentModes: readonly {
    mode: string;
    isStampable: boolean;
    requiresReference: boolean;
  }[];
  readonly parameters: readonly {
    key: string;
    valueNumeric: string | null;
    valueText: string | null;
    legalReference: string | null;
    confidence: 'A' | 'B' | 'C';
  }[];
  readonly g50Lines: readonly {
    internalKey: string;
    officialCode: string | null;
    labelFr: string;
    labelAr: string;
    position: number;
  }[];
}

export interface RulesetHeader {
  readonly code: string;
  readonly version: number;
  readonly legalReference: string;
  /** `YYYY-MM-DD` */
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
}

/** A published ruleset, as the API gives it to the engine, the browser and the van. */
export interface LegalRuleset extends RulesetHeader, RulesetContent {
  readonly id: string;
  readonly contentSha256: string;
}

// --- Reading ----------------------------------------------------------------------------

const missing = (key: string) => new FiscalError('RULESET_INCOMPLETE', { key });

export function parameter(content: RulesetContent, key: string) {
  return content.parameters.find((p) => p.key === key);
}

/** Null means that the law sets no value, for example no cap in 2026. */
export function optionalNumber(content: RulesetContent, key: string): Decimal | null {
  const found = parameter(content, key);
  if (!found) throw missing(key);
  return found.valueNumeric === null ? null : D(found.valueNumeric);
}

export function number(content: RulesetContent, key: string): Decimal {
  const value = optionalNumber(content, key);
  if (value === null) throw missing(key);
  return value;
}

export function text(content: RulesetContent, key: string): string {
  const value = parameter(content, key)?.valueText;
  if (value === null || value === undefined) throw missing(key);
  return value;
}

export function isOn(content: RulesetContent, key: string): boolean {
  const value = text(content, key);
  if (value !== 'true' && value !== 'false') throw missing(key);
  return value === 'true';
}

export function tvaRate(content: RulesetContent, code: string) {
  const found = content.tvaRates.find((r) => r.code === code);
  if (!found) throw new FiscalError('TVA_CODE_UNKNOWN', { code });
  return found;
}

export function paymentMode(content: RulesetContent, mode: string) {
  const found = content.paymentModes.find((m) => m.mode === mode);
  if (!found) throw new FiscalError('PAYMENT_MODE_UNKNOWN', { mode });
  return found;
}

/** Brackets from the lowest up, whatever order they were stored in. */
export const byLowerBound = <T extends { readonly lowerExclusive: string }>(
  brackets: readonly T[],
): T[] => [...brackets].sort((a, b) => D(a.lowerExclusive).cmp(b.lowerExclusive));

// --- Canonical form ---------------------------------------------------------------------

const amount = (value: string | null) => (value === null ? null : toAmount(value));
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The payload whose hash identifies a ruleset (`legal_ruleset.v1`, fiscal-dz.md section 2.2,
 * rule 5). The end date, titles and status are left out on purpose, so closing a period keeps
 * the hash. Rows are sorted by natural key, so their storage order cannot change it.
 */
export function rulesetPayload(header: RulesetHeader, content: RulesetContent) {
  return {
    schema: 'legal_ruleset.v1',
    code: header.code,
    version: String(header.version),
    effective_from: header.effectiveFrom,
    legal_reference: header.legalReference,
    tva_rates: [...content.tvaRates]
      .sort((a, b) => byText(a.code, b.code))
      .map((r) => ({
        code: r.code,
        rate: amount(r.rate),
        is_exempt: r.isExempt,
        legal_mention_fr: r.legalMentionFr,
        legal_mention_ar: r.legalMentionAr,
      })),
    stamp_brackets: byLowerBound(content.stampBrackets).map((b) => ({
      lower_exclusive: amount(b.lowerExclusive),
      upper_inclusive: amount(b.upperInclusive),
      duty_per_tranche: amount(b.dutyPerTranche),
    })),
    irg_brackets: byLowerBound(content.irgBrackets).map((b) => ({
      lower_exclusive: amount(b.lowerExclusive),
      upper_inclusive: amount(b.upperInclusive),
      rate: amount(b.rate),
    })),
    contribution_rates: [...content.contributionRates]
      .sort((a, b) => byText(a.scheme, b.scheme) || byText(a.payer, b.payer))
      .map((r) => ({
        scheme: r.scheme,
        payer: r.payer,
        rate: amount(r.rate),
        base_code: r.baseCode,
      })),
    payment_modes: [...content.paymentModes]
      .sort((a, b) => byText(a.mode, b.mode))
      .map((m) => ({
        mode: m.mode,
        is_stampable: m.isStampable,
        requires_reference: m.requiresReference,
      })),
    parameters: [...content.parameters]
      .sort((a, b) => byText(a.key, b.key))
      .map((p) => ({
        key: p.key,
        value_numeric: amount(p.valueNumeric),
        value_text: p.valueText,
        legal_reference: p.legalReference,
        confidence: p.confidence,
      })),
    g50_lines: [...content.g50Lines]
      .sort((a, b) => byText(a.internalKey, b.internalKey))
      .map((l) => ({
        internal_key: l.internalKey,
        official_code: l.officialCode,
        label_fr: l.labelFr,
        label_ar: l.labelAr,
        position: String(l.position),
      })),
  };
}

/** `content_sha256`. A rate changed behind our back no longer matches it. */
export const rulesetHash = (header: RulesetHeader, content: RulesetContent): string =>
  sha256Hex(canonicalize(rulesetPayload(header, content)));
