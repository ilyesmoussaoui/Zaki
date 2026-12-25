import type { IrgRule } from '@zaki/fiscal-engine';
import type { RubriqueKind, RubriqueMethod } from './slip.js';

export interface RubriqueTemplate {
  readonly code: string;
  readonly labelFr: string;
  readonly labelAr: string;
  readonly kind: RubriqueKind;
  readonly method: RubriqueMethod;
  readonly value?: string;
  readonly rate?: string;
  readonly formula?: string;
  readonly isContributory: boolean;
  readonly irgRule: IrgRule;
  readonly appliesToAll?: true;
  readonly glAccountCode?: string;
}

const earning = {
  kind: 'EARNING',
  isContributory: true,
  irgRule: 'MONTHLY',
  glAccountCode: '631',
} as const;
/** Allowances for expenses: outside the CNAS base (decree 96-208), but taxable. */
const allowance = { ...earning, isContributory: false } as const;
const deduction = { kind: 'DEDUCTION', isContributory: false, irgRule: 'NONE' } as const;
const PAY = 'SALAIRE_BASE * PRESENCE';

/**
 * A starting point for each company, which owns and changes its copy. The premiums and rates
 * here are company policy. Legal rates are never rubriques: they come from the ruleset.
 */
export const DEFAULT_RUBRIQUES: readonly RubriqueTemplate[] = [
  {
    ...earning,
    code: '100',
    labelFr: 'Salaire de base',
    labelAr: 'الأجر القاعدي',
    method: 'RATE_OF_BASE',
    formula: PAY,
    rate: '100',
    appliesToAll: true,
  },
  {
    ...earning,
    code: '110',
    labelFr: 'Absences',
    labelAr: 'الغيابات',
    method: 'UNITS_TIMES_RATE',
    formula: '-MIN(HEURES_ABSENCE ; HEURES_MOIS * PRESENCE)',
    appliesToAll: true,
  },
  {
    ...earning,
    code: '120',
    labelFr: 'Heures supplémentaires 50 %',
    labelAr: 'الساعات الإضافية 50 %',
    method: 'UNITS_TIMES_RATE',
    formula: 'HS50',
    rate: '150',
    appliesToAll: true,
  },
  {
    ...earning,
    code: '125',
    labelFr: 'Heures supplémentaires 75 %',
    labelAr: 'الساعات الإضافية 75 %',
    method: 'UNITS_TIMES_RATE',
    formula: 'HS75',
    rate: '175',
    appliesToAll: true,
  },
  {
    ...earning,
    code: '130',
    labelFr: 'Heures supplémentaires 100 %',
    labelAr: 'الساعات الإضافية 100 %',
    method: 'UNITS_TIMES_RATE',
    formula: 'HS100',
    rate: '200',
    appliesToAll: true,
  },
  {
    ...earning,
    code: '200',
    labelFr: 'Indemnité d’expérience (IEP)',
    labelAr: 'تعويض الخبرة المهنية',
    method: 'RATE_OF_BASE',
    formula: `${PAY} * ANCIENNETE`,
    rate: '1',
  },
  {
    ...earning,
    code: '210',
    labelFr: 'Prime de rendement mensuelle',
    labelAr: 'منحة المردودية الشهرية',
    method: 'RATE_OF_BASE',
    formula: PAY,
    rate: '10',
  },
  {
    ...earning,
    code: '215',
    labelFr: 'Prime de responsabilité',
    labelAr: 'منحة المسؤولية',
    method: 'FORMULA',
    formula: 'VALEUR * PRESENCE',
  },
  {
    ...earning,
    code: '220',
    labelFr: 'Prime trimestrielle ou annuelle',
    labelAr: 'منحة فصلية أو سنوية',
    method: 'FIXED',
    irgRule: 'OCCASIONAL',
  },
  {
    ...earning,
    code: '230',
    labelFr: 'Rappel de salaire',
    labelAr: 'مستحقات أجر سابقة',
    method: 'FIXED',
    irgRule: 'BACK_PAY',
  },
  {
    // Taxed with the month's pay, a draft choice to confirm with an accountant.
    ...earning,
    code: '240',
    labelFr: 'Commissions sur encaissements',
    labelAr: 'عمولات على التحصيلات',
    method: 'FORMULA',
    formula: 'COMMISSIONS',
    appliesToAll: true,
  },
  {
    ...allowance,
    code: '300',
    labelFr: 'Indemnité de panier',
    labelAr: 'تعويض الوجبة',
    method: 'UNITS_TIMES_RATE',
    formula: 'JOURS_PRESENCE',
    value: '400',
  },
  {
    ...allowance,
    code: '310',
    labelFr: 'Indemnité de transport',
    labelAr: 'تعويض النقل',
    method: 'UNITS_TIMES_RATE',
    formula: 'JOURS_PRESENCE',
    value: '150',
  },
  {
    ...allowance,
    code: '320',
    labelFr: 'Remboursement de frais',
    labelAr: 'تعويض المصاريف',
    method: 'FIXED',
    irgRule: 'NONE',
    glAccountCode: '625',
  },
  {
    ...deduction,
    code: '500',
    labelFr: 'Saisie ou opposition',
    labelAr: 'حجز على الأجر',
    method: 'FIXED',
    glAccountCode: '427',
  },
  {
    ...deduction,
    code: '510',
    labelFr: 'Mutuelle',
    labelAr: 'التعاضدية',
    method: 'FIXED',
    glAccountCode: '432',
  },
];
