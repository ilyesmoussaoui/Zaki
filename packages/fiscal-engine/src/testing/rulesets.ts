import type { RulesetContent } from '../ruleset.js';

type Parameter = RulesetContent['parameters'][number];
const num = (key: string, valueNumeric: string | null): Parameter => ({
  key,
  valueNumeric,
  valueText: null,
  legalReference: null,
  confidence: 'A',
});
const txt = (key: string, valueText: string): Parameter => ({
  ...num(key, null),
  valueText,
});

/** The seed values of fiscal-dz.md, section 2.4. For tests only: real rates come from the database. */
export const DZ_2026: RulesetContent = {
  tvaRates: [
    { code: 'TVA19', rate: '19', isExempt: false, legalMentionFr: null, legalMentionAr: null },
    { code: 'TVA9', rate: '9', isExempt: false, legalMentionFr: null, legalMentionAr: null },
    { code: 'EXO', rate: '0', isExempt: true, legalMentionFr: null, legalMentionAr: null },
    { code: 'FRANCHISE', rate: '0', isExempt: true, legalMentionFr: null, legalMentionAr: null },
    { code: 'IFU_NONE', rate: '0', isExempt: true, legalMentionFr: null, legalMentionAr: null },
  ],
  stampBrackets: [
    { lowerExclusive: '300', upperInclusive: '30000', dutyPerTranche: '1' },
    { lowerExclusive: '30000', upperInclusive: '100000', dutyPerTranche: '1.5' },
    { lowerExclusive: '100000', upperInclusive: null, dutyPerTranche: '2' },
  ],
  irgBrackets: [
    { lowerExclusive: '0', upperInclusive: '20000', rate: '0' },
    { lowerExclusive: '20000', upperInclusive: '40000', rate: '23' },
    { lowerExclusive: '40000', upperInclusive: '80000', rate: '27' },
    { lowerExclusive: '80000', upperInclusive: '160000', rate: '30' },
    { lowerExclusive: '160000', upperInclusive: '320000', rate: '33' },
    { lowerExclusive: '320000', upperInclusive: null, rate: '35' },
  ],
  contributionRates: [
    { scheme: 'CNAS', payer: 'EMPLOYEE', rate: '9', baseCode: 'CONTRIBUTORY_GROSS' },
    { scheme: 'CNAS', payer: 'EMPLOYER', rate: '26', baseCode: 'CONTRIBUTORY_GROSS' },
    { scheme: 'CACOBATPH_LEAVE', payer: 'EMPLOYER', rate: '12.21', baseCode: 'CNAS_BASE' },
    { scheme: 'CACOBATPH_WEATHER', payer: 'EMPLOYEE', rate: '0.375', baseCode: 'CNAS_BASE' },
    { scheme: 'CACOBATPH_WEATHER', payer: 'EMPLOYER', rate: '0.375', baseCode: 'CNAS_BASE' },
    { scheme: 'TRAINING_TAX', payer: 'EMPLOYER', rate: '1', baseCode: 'GROSS_PAYROLL' },
    { scheme: 'APPRENTICESHIP_TAX', payer: 'EMPLOYER', rate: '1', baseCode: 'GROSS_PAYROLL' },
  ],
  paymentModes: [
    { mode: 'CASH', isStampable: true, requiresReference: false },
    { mode: 'CHECK', isStampable: false, requiresReference: true },
    { mode: 'DRAFT', isStampable: false, requiresReference: true },
    { mode: 'BANK_TRANSFER', isStampable: false, requiresReference: true },
    { mode: 'CARD', isStampable: false, requiresReference: true },
    { mode: 'CASH_BANK_DEPOSIT', isStampable: true, requiresReference: true },
  ],
  parameters: [
    num('irg_occasional_rate', '10'),
    txt('irg_deductible_schemes', 'CNAS'),
    num('annual_leave_days_per_month', '2.5'),
    num('social_due_days', '30'),
    num('snmg_monthly', '24000'),
    num('stamp_exempt_up_to', '300'),
    num('stamp_tranche_size', '100'),
    num('stamp_minimum', '5'),
    num('stamp_maximum', null),
    txt('stamp_method', 'WHOLE_AMOUNT'),
    num('supplier_cash_limit_ttc', '1000000'),
    txt('tva_catchup_rule', 'DEC20_NEXT_YEAR'),
    num('g50_due_day', '20'),
    num('irg_abatement_rate', '40'),
    num('irg_abatement_min', '1000'),
    num('irg_abatement_max', '1500'),
    num('irg_exempt_up_to', '30000'),
    num('irg_smoothing_up_to', '35000'),
    txt('irg_smoothing_factor', '137/51'),
    txt('irg_smoothing_offset', '27925/8'),
    num('irg_reduced_smoothing_up_to', '42500'),
    txt('irg_reduced_smoothing_factor', '93/61'),
    txt('irg_reduced_smoothing_offset', '81213/41'),
  ],
  g50Lines: [],
};

/** The same ruleset with some parameters replaced. */
export const withParameters = (
  content: RulesetContent,
  changes: Readonly<Record<string, string | null>>,
): RulesetContent => ({
  ...content,
  parameters: content.parameters.map((p) => {
    const value = changes[p.key];
    if (value === undefined) return p;
    return p.valueText === null ? { ...p, valueNumeric: value } : { ...p, valueText: value };
  }),
});

/** Bill only: nobody has seen it in the Journal officiel yet. */
export const DZ_2027_DRAFT = withParameters(DZ_2026, {
  stamp_maximum: '10000',
  tva_catchup_rule: 'DECEMBER_RETURN_NEXT_YEAR',
});
