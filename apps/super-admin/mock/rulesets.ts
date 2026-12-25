import type { platform, ResponseOf } from '@zaki/contracts';
import { omit } from '@zaki/ui';
import type { z } from 'zod';

type Content = z.output<typeof platform.rulesetContent>;
export type Detail = ResponseOf<typeof platform.legalRulesets.get>;
type Impact = z.output<typeof platform.rulesetImpact>;

/** Seed values of fiscal-dz.md, section 2.4. They only feed the sample screens. */
const parameter = (
  key: string,
  value: string | null,
  confidence: 'A' | 'B' | 'C',
  text = false,
): Content['parameters'][number] => ({
  key,
  valueNumeric: text ? null : value,
  valueText: text ? value : null,
  legalReference: null,
  confidence,
});
const bracket = (lower: string, upper: string | null) => ({
  lowerExclusive: lower,
  upperInclusive: upper,
});

const content = (year: 2025 | 2026 | 2027): Content => ({
  tvaRates: [
    { code: 'TVA19', rate: '19.0000', isExempt: false, legalMentionFr: null, legalMentionAr: null },
    { code: 'TVA9', rate: '9.0000', isExempt: false, legalMentionFr: null, legalMentionAr: null },
    { code: 'EXO', rate: '0.0000', isExempt: true, legalMentionFr: null, legalMentionAr: null },
    {
      code: 'FRANCHISE',
      rate: '0.0000',
      isExempt: true,
      legalMentionFr: null,
      legalMentionAr: null,
    },
  ],
  stampBrackets: [
    { ...bracket('300.0000', '30000.0000'), dutyPerTranche: '1.0000' },
    { ...bracket('30000.0000', '100000.0000'), dutyPerTranche: '1.5000' },
    { ...bracket('100000.0000', null), dutyPerTranche: '2.0000' },
  ],
  irgBrackets: [
    { ...bracket('0.0000', '20000.0000'), rate: '0.0000' },
    { ...bracket('20000.0000', '40000.0000'), rate: '23.0000' },
    { ...bracket('40000.0000', '80000.0000'), rate: '27.0000' },
    { ...bracket('80000.0000', '160000.0000'), rate: '30.0000' },
    { ...bracket('160000.0000', '320000.0000'), rate: '33.0000' },
    { ...bracket('320000.0000', null), rate: '35.0000' },
  ],
  contributionRates: [
    { scheme: 'CNAS', payer: 'EMPLOYEE', rate: '9.0000', baseCode: 'GROSS' },
    { scheme: 'CNAS', payer: 'EMPLOYER', rate: '26.0000', baseCode: 'GROSS' },
    { scheme: 'CACOBATPH_LEAVE', payer: 'EMPLOYER', rate: '12.2100', baseCode: 'CNAS' },
    { scheme: 'CACOBATPH_WEATHER', payer: 'EMPLOYEE', rate: '0.3750', baseCode: 'CNAS' },
    { scheme: 'CACOBATPH_WEATHER', payer: 'EMPLOYER', rate: '0.3750', baseCode: 'CNAS' },
  ],
  parameters: [
    parameter('stamp_exempt_up_to', '300.0000', 'A'),
    parameter('stamp_tranche_size', '100.0000', 'A'),
    parameter('stamp_minimum', '5.0000', 'A'),
    parameter('stamp_maximum', year === 2027 ? '10000.0000' : null, 'A'),
    parameter('stamp_method', 'WHOLE_AMOUNT', 'B', true),
    parameter('supplier_cash_limit_ttc', '1000000.0000', 'B'),
    parameter('g50_due_day', '20.0000', 'A'),
    parameter(
      'snmg_monthly',
      year === 2025 ? '20000.0000' : '24000.0000',
      year === 2025 ? 'C' : 'B',
    ),
    parameter(
      'tva_catchup_rule',
      year === 2027 ? 'DECEMBER_RETURN_NEXT_YEAR' : 'DEC20_NEXT_YEAR',
      year === 2027 ? 'B' : 'A',
      true,
    ),
    parameter('client_statement_monthly', String(year === 2027), 'B', true),
    parameter('publisher_commitment_required', String(year === 2027), 'A', true),
  ],
  paymentModes: [
    { mode: 'CASH', isStampable: true, requiresReference: false },
    { mode: 'CHECK', isStampable: false, requiresReference: true },
  ],
  g50Lines: [],
});

const uuid = (n: number) => `01940000-0000-7000-8000-00000000f${String(n).padStart(3, '0')}`;
let revision = 1;
export const sha = () => (revision++).toString(16).padStart(64, 'a');

const ruleset = (year: 2025 | 2026 | 2027): Detail => ({
  id: uuid(year - 2000),
  code: `DZ-${year}`,
  version: 1,
  titleFr: `Loi de finances ${year}`,
  titleAr: `قانون المالية ${year}`,
  legalReference:
    year === 2027
      ? 'Projet de loi de finances 2027, articles 16, 37 et 53. À remplacer par la référence du Journal officiel.'
      : `Loi de finances ${year}`,
  effectiveFrom: `${year}-01-01`,
  effectiveTo: year === 2027 ? null : `${year}-12-31`,
  status: year === 2025 ? 'SUPERSEDED' : year === 2026 ? 'PUBLISHED' : 'DRAFT',
  contentSha256: year === 2027 ? null : sha(),
  publishedAt: year === 2027 ? null : `${year - 1}-12-30T09:12:00.000Z`,
  currentSha256: sha(),
  content: content(year),
  issues:
    year === 2027
      ? [{ severity: 'WARNING', path: 'parameters.snmg_monthly', code: 'unconfirmed_source' }]
      : [],
  approval: null,
  approvalNeededFrom: 'ANOTHER_ADMINISTRATOR',
});
export const rulesets: Detail[] = [ruleset(2027), ruleset(2026), ruleset(2025)];

const flat = (value: Content): Map<string, string | null> =>
  new Map([
    ...value.parameters.map(
      (item) => [`parameters.${item.key}`, item.valueNumeric ?? item.valueText] as const,
    ),
    ...value.tvaRates.map((item) => [`tvaRates.${item.code}`, item.rate] as const),
    ...value.stampBrackets.map(
      (item) => [`stampBrackets.${item.lowerExclusive}`, item.dutyPerTranche] as const,
    ),
    ...value.irgBrackets.map((item) => [`irgBrackets.${item.lowerExclusive}`, item.rate] as const),
    ...value.contributionRates.map(
      (item) => [`contributionRates.${item.scheme}.${item.payer}`, item.rate] as const,
    ),
  ]);

/** Fixed answers for the sample amounts. The real ones come from the fiscal engine. */
const SAMPLES: readonly [received: string, uncapped: string, capped: string][] = [
  ['250.0000', '0.0000', '0.0000'],
  ['21438.4200', '215.0000', '215.0000'],
  ['85000.0000', '1275.0000', '1275.0000'],
  ['750000.0000', '15000.0000', '10000.0000'],
];

export function impactOf(detail: Detail): Impact {
  const before = rulesets.find(
    (item) => item.effectiveFrom < detail.effectiveFrom && item.status !== 'DRAFT',
  );
  const [old, next] = [before && flat(before.content), flat(detail.content)];
  const cap = (of: Detail) =>
    of.content.parameters.find((item) => item.key === 'stamp_maximum')?.valueNumeric;
  return {
    comparedWith: before ? omit(before, 'content') : null,
    changes: old
      ? [...next].flatMap(([path, after]) => {
          const was = old.get(path) ?? null;
          return was === after ? [] : [{ path, before: was, after }];
        })
      : [],
    stampSamples: SAMPLES.map(([received, uncapped, capped]) => ({
      received,
      before: before ? (cap(before) ? capped : uncapped) : null,
      after: cap(detail) ? capped : uncapped,
    })),
    replaces:
      before?.effectiveTo === null && detail.status === 'DRAFT'
        ? [
            {
              id: before.id,
              code: before.code,
              version: before.version,
              effect: 'CLOSE',
              newEffectiveTo: '2026-12-31',
            },
          ]
        : [],
    conflictsWith: null,
  };
}
