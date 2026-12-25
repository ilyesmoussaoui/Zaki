import type { RulesetContent } from './ruleset.js';

const number = (key: string, valueNumeric: string | null) =>
  ({ key, valueNumeric, valueText: null, legalReference: null, confidence: 'A' }) as const;
const text = (key: string, valueText: string) =>
  ({ key, valueNumeric: null, valueText, legalReference: null, confidence: 'A' }) as const;

/** The 2026 figures of fiscal-dz.md section 2.4, for tests only. */
export function rulesetFixture(overrides: Partial<RulesetContent> = {}): RulesetContent {
  const none = { legalMentionFr: null, legalMentionAr: null };
  return {
    tvaRates: [
      { code: 'TVA19', rate: '19', isExempt: false, ...none },
      { code: 'TVA9', rate: '9', isExempt: false, ...none },
      { code: 'EXO', rate: '0', isExempt: true, ...none },
      { code: 'FRANCHISE', rate: '0', isExempt: true, ...none },
      { code: 'IFU_NONE', rate: '0', isExempt: true, ...none },
    ],
    stampBrackets: [
      { lowerExclusive: '300', upperInclusive: '30000', dutyPerTranche: '1' },
      { lowerExclusive: '30000', upperInclusive: '100000', dutyPerTranche: '1.5' },
      { lowerExclusive: '100000', upperInclusive: null, dutyPerTranche: '2' },
    ],
    irgBrackets: [
      { lowerExclusive: '0', upperInclusive: '20000', rate: '0' },
      { lowerExclusive: '20000', upperInclusive: null, rate: '23' },
    ],
    contributionRates: [
      { scheme: 'CNAS', payer: 'EMPLOYEE', rate: '9', baseCode: 'CONTRIBUTORY_GROSS' },
      { scheme: 'CNAS', payer: 'EMPLOYER', rate: '26', baseCode: 'CONTRIBUTORY_GROSS' },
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
      number('stamp_exempt_up_to', '300'),
      number('stamp_tranche_size', '100'),
      number('stamp_minimum', '5'),
      number('stamp_maximum', null),
      text('stamp_method', 'WHOLE_AMOUNT'),
      number('supplier_cash_limit_ttc', '1000000'),
      text('tva_catchup_rule', 'DEC20_NEXT_YEAR'),
      text('client_statement_monthly', 'false'),
      text('publisher_commitment_required', 'false'),
      number('g50_due_day', '20'),
      text('annual_return_due', '04-30'),
      number('snmg_monthly', '24000'),
      number('irg_abatement_rate', '40'),
      number('irg_abatement_min', '1000'),
      number('irg_abatement_max', '1500'),
      number('irg_exempt_up_to', '30000'),
      number('irg_smoothing_up_to', '35000'),
      text('irg_smoothing_factor', '137/51'),
      text('irg_smoothing_offset', '27925/8'),
      number('irg_reduced_smoothing_up_to', '42500'),
      text('irg_reduced_smoothing_factor', '93/61'),
      text('irg_reduced_smoothing_offset', '81213/41'),
      number('irg_occasional_rate', '10'),
      text('irg_deductible_schemes', 'CNAS'),
      number('annual_leave_days_per_month', '2.5'),
      number('social_due_days', '30'),
    ],
    g50Lines: [
      {
        internalKey: 'STAMP_DUTY',
        officialCode: null,
        labelFr: 'Droit de timbre',
        labelAr: 'حق الطابع',
        position: 1,
      },
    ],
    ...overrides,
  };
}

export function withParameter(
  content: RulesetContent,
  key: string,
  change: Partial<RulesetContent['parameters'][number]>,
): RulesetContent {
  return {
    ...content,
    parameters: content.parameters.map((p) => (p.key === key ? { ...p, ...change } : p)),
  };
}
