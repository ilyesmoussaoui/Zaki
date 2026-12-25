import { D, type Decimal } from '@zaki/fiscal-engine';
import type { Values } from './formula.js';

/**
 * What a formula may read. French names, because the people who write formulas are payroll
 * accountants. `example` is a full month at 60,000 DA with some of everything.
 */
export const VARIABLES = {
  SALAIRE_BASE: {
    fr: 'Salaire de base du contrat',
    ar: 'الأجر القاعدي في العقد',
    example: '60000',
  },
  TAUX_HORAIRE: { fr: 'Salaire de base d’une heure', ar: 'أجر الساعة', example: '346.1605' },
  TAUX_JOUR: { fr: 'Salaire de base d’un jour', ar: 'أجر اليوم', example: '2769.2309' },
  HEURES_MOIS: {
    fr: 'Heures mensuelles du contrat',
    ar: 'ساعات العمل الشهرية في العقد',
    example: '173.33',
  },
  PRESENCE: {
    fr: 'Part du mois passée dans l’entreprise (1 = mois entier)',
    ar: 'نسبة الشهر المقضية في المؤسسة (1 = شهر كامل)',
    example: '1',
  },
  JOURS_PAYES: { fr: 'Jours payés', ar: 'الأيام المدفوعة', example: '21' },
  JOURS_PRESENCE: {
    fr: 'Jours de présence réelle, sans congés ni jours fériés',
    ar: 'أيام الحضور الفعلي دون العطل والأعياد',
    example: '20',
  },
  HEURES_TRAVAILLEES: { fr: 'Heures travaillées', ar: 'ساعات العمل الفعلية', example: '168' },
  HEURES_ABSENCE: {
    fr: 'Heures d’absence non payées',
    ar: 'ساعات الغياب غير المدفوعة',
    example: '8',
  },
  HS50: { fr: 'Heures supplémentaires à 50 %', ar: 'الساعات الإضافية بنسبة 50 %', example: '6' },
  HS75: { fr: 'Heures supplémentaires à 75 %', ar: 'الساعات الإضافية بنسبة 75 %', example: '2' },
  HS100: { fr: 'Heures supplémentaires à 100 %', ar: 'الساعات الإضافية بنسبة 100 %', example: '4' },
  ANCIENNETE: { fr: 'Années entières d’ancienneté', ar: 'سنوات الأقدمية الكاملة', example: '6' },
  ENFANTS: { fr: 'Enfants à charge', ar: 'الأطفال المكفولون', example: '2' },
  SNMG: {
    fr: 'Salaire minimum légal du mois',
    ar: 'الأجر الوطني الأدنى المضمون',
    example: '24000',
  },
  COMMISSIONS: {
    fr: 'Commissions arrêtées et pas encore payées',
    ar: 'العمولات المقفلة غير المدفوعة',
    example: '8500',
  },
  BRUT: {
    fr: 'Total des gains des rubriques précédentes',
    ar: 'مجموع المكاسب في العناصر السابقة',
    example: '66000',
  },
  COTISABLE: {
    fr: 'Part cotisable des rubriques précédentes',
    ar: 'الجزء الخاضع للاشتراك من العناصر السابقة',
    example: '62000',
  },
  VALEUR: {
    fr: 'Valeur de la rubrique pour cet employé',
    ar: 'قيمة العنصر لهذا الموظف',
    example: '1500',
  },
  TAUX: {
    fr: 'Taux de la rubrique pour cet employé',
    ar: 'نسبة العنصر لهذا الموظف',
    example: '10',
  },
  QUANTITE: {
    fr: 'Quantité saisie pour cet employé',
    ar: 'الكمية المدخلة لهذا الموظف',
    example: '1',
  },
} as const satisfies Record<string, { fr: string; ar: string; example: string }>;

export type VariableName = keyof typeof VARIABLES;
export const VARIABLE_NAMES: ReadonlySet<string> = new Set(Object.keys(VARIABLES));
export const EXAMPLE = Object.fromEntries(
  Object.entries(VARIABLES).map(([name, v]) => [name, D(v.example)]),
) as Values & Record<VariableName, Decimal>;
