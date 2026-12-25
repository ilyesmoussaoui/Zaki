import type { RulesetContent } from '@zaki/fiscal-engine';

const parameter = (key: string, value: string, isText = false) => ({
  key,
  valueNumeric: isText ? null : value,
  valueText: isText ? value : null,
  legalReference: null,
  confidence: 'A' as const,
});

/** The sample scale. The real one comes from the published legal ruleset, through the API. */
export const SAMPLE_RULESET: RulesetContent = {
  tvaRates: [],
  stampBrackets: [],
  paymentModes: [],
  g50Lines: [],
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
  parameters: [
    parameter('irg_occasional_rate', '10'),
    parameter('irg_deductible_schemes', 'CNAS', true),
    parameter('irg_abatement_rate', '40'),
    parameter('irg_abatement_min', '1000'),
    parameter('irg_abatement_max', '1500'),
    parameter('irg_exempt_up_to', '30000'),
    parameter('irg_smoothing_up_to', '35000'),
    parameter('irg_smoothing_factor', '137/51', true),
    parameter('irg_smoothing_offset', '27925/8', true),
    parameter('irg_reduced_smoothing_up_to', '42500'),
    parameter('irg_reduced_smoothing_factor', '93/61', true),
    parameter('irg_reduced_smoothing_offset', '81213/41', true),
  ],
};
