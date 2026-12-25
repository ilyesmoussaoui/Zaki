import { Decimal } from 'decimal.js';
import { addDays, type IsoDate } from './calendar.js';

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
  readonly effectiveFrom: IsoDate;
  readonly effectiveTo: IsoDate | null;
}

// --- Validation -------------------------------------------------------------------------

export interface RulesetIssue {
  readonly severity: 'ERROR' | 'WARNING';
  readonly path: string;
  readonly code: string;
  readonly params?: Readonly<Record<string, string>>;
}

type ParameterKind = 'NUMBER' | 'NUMBER_OR_NONE' | 'BOOLEAN' | 'FRACTION' | readonly string[];

/** Every parameter the engine reads. A ruleset without one of them would fail on a customer. */
const PARAMETERS: Readonly<Record<string, ParameterKind>> = {
  stamp_exempt_up_to: 'NUMBER',
  stamp_tranche_size: 'NUMBER',
  stamp_minimum: 'NUMBER',
  stamp_maximum: 'NUMBER_OR_NONE',
  stamp_method: ['WHOLE_AMOUNT', 'MARGINAL'],
  supplier_cash_limit_ttc: 'NUMBER',
  tva_catchup_rule: ['DEC20_NEXT_YEAR', 'DECEMBER_RETURN_NEXT_YEAR'],
  client_statement_monthly: 'BOOLEAN',
  publisher_commitment_required: 'BOOLEAN',
  g50_due_day: 'NUMBER',
  snmg_monthly: 'NUMBER',
  irg_abatement_rate: 'NUMBER',
  irg_abatement_min: 'NUMBER',
  irg_abatement_max: 'NUMBER',
  irg_exempt_up_to: 'NUMBER',
  irg_smoothing_up_to: 'NUMBER',
  irg_smoothing_factor: 'FRACTION',
  irg_smoothing_offset: 'FRACTION',
  irg_reduced_smoothing_up_to: 'NUMBER',
  irg_reduced_smoothing_factor: 'FRACTION',
  irg_reduced_smoothing_offset: 'FRACTION',
};

const SETTLEMENT_MODES = ['CASH', 'CHECK', 'DRAFT', 'BANK_TRANSFER', 'CARD', 'CASH_BANK_DEPOSIT'];

function bracketIssues(
  path: string,
  brackets: readonly { lowerExclusive: string; upperInclusive: string | null }[],
  firstLower: Decimal | null,
): RulesetIssue[] {
  const error = (index: number, code: string): RulesetIssue => ({
    severity: 'ERROR',
    path: `${path}.${index}`,
    code,
  });
  if (brackets.length === 0) return [{ severity: 'ERROR', path, code: 'missing' }];
  const sorted = [...brackets].sort((a, b) => new Decimal(a.lowerExclusive).cmp(b.lowerExclusive));
  return sorted.flatMap((bracket, index) => {
    const lower = new Decimal(bracket.lowerExclusive);
    const expected = index === 0 ? firstLower : (sorted[index - 1]?.upperInclusive ?? null);
    const found: RulesetIssue[] = [];
    if (expected !== null && !lower.eq(expected)) found.push(error(index, 'bracket_gap'));
    const isLast = index === sorted.length - 1;
    if (isLast && bracket.upperInclusive !== null) found.push(error(index, 'last_bracket_closed'));
    if (!isLast && bracket.upperInclusive === null) found.push(error(index, 'open_bracket_inside'));
    if (bracket.upperInclusive !== null && lower.gte(bracket.upperInclusive))
      found.push(error(index, 'bracket_reversed'));
    return found;
  });
}

function parameterFits(kind: ParameterKind, numeric: string | null, text: string | null): boolean {
  if (kind === 'NUMBER') return numeric !== null && text === null && !new Decimal(numeric).isNeg();
  if (kind === 'NUMBER_OR_NONE')
    return text === null && (numeric === null || !new Decimal(numeric).isNeg());
  if (numeric !== null || text === null) return false;
  if (kind === 'BOOLEAN') return text === 'true' || text === 'false';
  if (kind === 'FRACTION') return /^\d+\/[1-9]\d*$/.test(text);
  return kind.includes(text);
}

export function parameter(content: RulesetContent, key: string) {
  return content.parameters.find((p) => p.key === key);
}

export function validateRuleset(content: RulesetContent): RulesetIssue[] {
  const issues: RulesetIssue[] = [];
  const error = (path: string, code: string) => issues.push({ severity: 'ERROR', path, code });
  const warn = (path: string, code: string, params?: Record<string, string>) =>
    issues.push({ severity: 'WARNING', path, code, ...(params && { params }) });

  // A key given twice would be refused by the database with a far less helpful message.
  const unique = (path: string, keys: readonly string[]) => {
    for (const key of new Set(keys.filter((k, i) => keys.indexOf(k) !== i)))
      error(`${path}.${key}`, 'duplicate');
  };
  unique(
    'tvaRates',
    content.tvaRates.map((r) => r.code),
  );
  unique(
    'paymentModes',
    content.paymentModes.map((m) => m.mode),
  );
  unique(
    'parameters',
    content.parameters.map((p) => p.key),
  );
  unique(
    'contributionRates',
    content.contributionRates.map((r) => `${r.scheme}:${r.payer}`),
  );
  unique(
    'g50Lines',
    content.g50Lines.map((l) => l.internalKey),
  );

  for (const code of ['EXO', 'FRANCHISE', 'IFU_NONE'])
    if (!content.tvaRates.some((r) => r.code === code)) error(`tvaRates.${code}`, 'missing');
  if (!content.tvaRates.some((r) => !r.isExempt)) error('tvaRates', 'no_taxable_rate');
  for (const rate of content.tvaRates)
    if (rate.isExempt !== new Decimal(rate.rate).isZero())
      error(`tvaRates.${rate.code}`, 'exempt_rate_mismatch');

  const exempt = parameter(content, 'stamp_exempt_up_to')?.valueNumeric ?? null;
  issues.push(
    ...bracketIssues(
      'stampBrackets',
      content.stampBrackets,
      exempt === null ? null : new Decimal(exempt),
    ),
    ...bracketIssues('irgBrackets', content.irgBrackets, new Decimal(0)),
  );

  for (const mode of SETTLEMENT_MODES)
    if (!content.paymentModes.some((m) => m.mode === mode))
      error(`paymentModes.${mode}`, 'missing');
  for (const mode of content.paymentModes) {
    if (!SETTLEMENT_MODES.includes(mode.mode))
      error(`paymentModes.${mode.mode}`, 'not_a_settlement');
    else if (mode.mode !== 'CASH' && !mode.requiresReference)
      error(`paymentModes.${mode.mode}`, 'reference_required');
  }

  for (const [key, kind] of Object.entries(PARAMETERS)) {
    const found = parameter(content, key);
    if (!found) error(`parameters.${key}`, 'missing');
    else if (!parameterFits(kind, found.valueNumeric, found.valueText))
      error(`parameters.${key}`, 'wrong_type');
  }
  const tranche = parameter(content, 'stamp_tranche_size')?.valueNumeric;
  if (tranche != null && new Decimal(tranche).isZero())
    error('parameters.stamp_tranche_size', 'zero');

  for (const item of content.parameters) {
    if (!Object.hasOwn(PARAMETERS, item.key)) warn(`parameters.${item.key}`, 'unknown_parameter');
    if (item.confidence !== 'A')
      warn(`parameters.${item.key}`, 'unconfirmed_source', { confidence: item.confidence });
  }
  if (content.g50Lines.length === 0) error('g50Lines', 'missing');
  if (content.g50Lines.some((l) => l.officialCode === null))
    warn('g50Lines', 'official_code_missing');
  return issues;
}

// --- Canonical form ---------------------------------------------------------------------

const amount = (value: string | null) => (value === null ? null : new Decimal(value).toFixed(4));
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byAmount = (a: { lowerExclusive: string }, b: { lowerExclusive: string }) =>
  new Decimal(a.lowerExclusive).cmp(b.lowerExclusive);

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
    stamp_brackets: [...content.stampBrackets].sort(byAmount).map((b) => ({
      lower_exclusive: amount(b.lowerExclusive),
      upper_inclusive: amount(b.upperInclusive),
      duty_per_tranche: amount(b.dutyPerTranche),
    })),
    irg_brackets: [...content.irgBrackets].sort(byAmount).map((b) => ({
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

// --- Comparison -------------------------------------------------------------------------

export interface RulesetChange {
  readonly path: string;
  readonly before: string | null;
  readonly after: string | null;
}

type Leaf = string | boolean | null;

function flatten(content: RulesetContent): Map<string, string> {
  const flat = new Map<string, string>();
  const put = (path: string, row: Record<string, Leaf>) => {
    for (const [field, value] of Object.entries(row))
      if (value !== null) flat.set(`${path}.${field}`, String(value));
  };
  for (const { code, rate, ...rest } of content.tvaRates)
    put(`tvaRates.${code}`, { rate: amount(rate), ...rest });
  for (const b of content.stampBrackets)
    put(`stampBrackets.${amount(b.lowerExclusive)}`, {
      upperInclusive: amount(b.upperInclusive),
      dutyPerTranche: amount(b.dutyPerTranche),
    });
  for (const b of content.irgBrackets)
    put(`irgBrackets.${amount(b.lowerExclusive)}`, {
      upperInclusive: amount(b.upperInclusive),
      rate: amount(b.rate),
    });
  for (const r of content.contributionRates)
    put(`contributionRates.${r.scheme}.${r.payer}`, { rate: amount(r.rate), baseCode: r.baseCode });
  for (const { mode, ...rest } of content.paymentModes) put(`paymentModes.${mode}`, rest);
  for (const { key, valueNumeric, ...rest } of content.parameters)
    put(`parameters.${key}`, { valueNumeric: amount(valueNumeric), ...rest });
  for (const { internalKey, position, ...rest } of content.g50Lines)
    put(`g50Lines.${internalKey}`, { position: String(position), ...rest });
  return flat;
}

/** Every value that differs, so a reviewer reads the change and not two whole rulesets. */
export function compareRulesets(before: RulesetContent, after: RulesetContent): RulesetChange[] {
  const a = flatten(before);
  const b = flatten(after);
  return [...new Set([...a.keys(), ...b.keys()])]
    .sort(byText)
    .filter((path) => a.get(path) !== b.get(path))
    .map((path) => ({ path, before: a.get(path) ?? null, after: b.get(path) ?? null }));
}

// --- Period -----------------------------------------------------------------------------

export interface PublishedPeriod {
  readonly id: string;
  readonly code: string;
  readonly effectiveFrom: IsoDate;
  readonly effectiveTo: IsoDate | null;
}

export type PublicationStep =
  /** The same law, corrected: the earlier version is replaced. */
  | { readonly kind: 'SUPERSEDE'; readonly id: string }
  /** The open-ended ruleset before this one now ends the day before. */
  | { readonly kind: 'CLOSE'; readonly id: string; readonly effectiveTo: IsoDate }
  /** A dated ruleset must end earlier than published: an identical, shorter version replaces it. */
  | { readonly kind: 'SHORTEN'; readonly id: string; readonly effectiveTo: IsoDate };

export type PublicationPlan =
  | { readonly ok: true; readonly steps: readonly PublicationStep[] }
  | { readonly ok: false; readonly conflictsWith: PublishedPeriod };

const FOREVER = '9999-12-31';

/** What must happen to the published rulesets so that no day has two of them, or loses its only one. */
export function planPublication(
  draft: Pick<RulesetHeader, 'code' | 'effectiveFrom' | 'effectiveTo'>,
  published: readonly PublishedPeriod[],
): PublicationPlan {
  const draftEnd = draft.effectiveTo ?? FOREVER;
  const steps: PublicationStep[] = [];
  for (const other of published) {
    const otherEnd = other.effectiveTo ?? FOREVER;
    if (otherEnd < draft.effectiveFrom || draftEnd < other.effectiveFrom) continue;
    // The draft stops first: the days after it would be left without any ruleset.
    if (draftEnd < otherEnd) return { ok: false, conflictsWith: other };
    if (other.code === draft.code) {
      if (other.effectiveFrom !== draft.effectiveFrom) return { ok: false, conflictsWith: other };
      steps.push({ kind: 'SUPERSEDE', id: other.id });
    } else if (other.effectiveFrom < draft.effectiveFrom) {
      const effectiveTo = addDays(draft.effectiveFrom, -1);
      steps.push({
        kind: other.effectiveTo === null ? 'CLOSE' : 'SHORTEN',
        id: other.id,
        effectiveTo,
      });
    } else {
      return { ok: false, conflictsWith: other };
    }
  }
  return { ok: true, steps };
}

// --- Effect on sample receipts ----------------------------------------------------------

/** Stamp duty on one cash receipt (fiscal-dz.md, section 6.2). */
export function stampDuty(content: RulesetContent, received: string): string {
  const number = (key: string) => {
    const value = parameter(content, key)?.valueNumeric;
    return value == null ? null : new Decimal(value);
  };
  const exempt = number('stamp_exempt_up_to');
  const size = number('stamp_tranche_size');
  const minimum = number('stamp_minimum');
  if (!exempt || !size || !minimum)
    throw new Error('Validate the ruleset before computing with it');

  const cash = new Decimal(received);
  if (cash.lte(exempt)) return '0.0000';
  const tranches = (value: Decimal) => value.div(size).ceil();
  const brackets = [...content.stampBrackets].sort(byAmount);
  const reached = (upper: string | null) => upper === null || cash.lte(upper);

  let duty: Decimal;
  if (parameter(content, 'stamp_method')?.valueText === 'MARGINAL') {
    duty = new Decimal(0);
    let counted = new Decimal(0);
    for (const bracket of brackets) {
      const upTo = tranches(
        reached(bracket.upperInclusive) ? cash : new Decimal(bracket.upperInclusive ?? 0),
      );
      duty = duty.plus(upTo.minus(counted).times(bracket.dutyPerTranche));
      counted = upTo;
      if (reached(bracket.upperInclusive)) break;
    }
  } else {
    const bracket = brackets.find((b) => reached(b.upperInclusive));
    if (!bracket) throw new Error('Validate the ruleset before computing with it');
    duty = tranches(cash).times(bracket.dutyPerTranche);
  }
  duty = Decimal.max(duty, minimum);
  const maximum = number('stamp_maximum');
  return (maximum ? Decimal.min(duty, maximum) : duty).toFixed(4);
}

/** Receipts on each side of every bound, plus everyday amounts. */
export const SAMPLE_RECEIPTS = [
  '300.0000',
  '300.0100',
  '1001.0000',
  '30000.0000',
  '30000.0100',
  '100000.0000',
  '100000.0100',
  '500000.0100',
  '1190000.0000',
] as const;
