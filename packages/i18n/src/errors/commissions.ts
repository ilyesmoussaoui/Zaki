import type { Catalogs } from '../translate.js';

const fr = {
  'errors.commissions.month_not_over': 'Le mois {month} n’est pas terminé.',
  'errors.commissions.later_month_validated':
    'Le mois {month} de ce vendeur est déjà validé : les oublis iront dans le prochain relevé.',
  'errors.commissions.earlier_month_open': 'Validez d’abord le mois {month} de ce vendeur.',
  'errors.commissions.total_changed':
    'Des encaissements ont changé depuis l’affichage. Nouveau total : {total} DA.',
  'errors.commissions.paid_by_payroll':
    'Ce vendeur est salarié : sa commission est payée avec son bulletin de paie.',
} as const;

export const commissionErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.commissions.month_not_over': 'الشهر {month} لم ينته بعد.',
    'errors.commissions.later_month_validated':
      'تمت المصادقة على الشهر {month} لهذا البائع: ما نُسي يُضاف إلى الكشف القادم.',
    'errors.commissions.earlier_month_open': 'صادق أولا على الشهر {month} لهذا البائع.',
    'errors.commissions.total_changed': 'تغيّرت التحصيلات منذ العرض. المجموع الجديد: {total} دج.',
    'errors.commissions.paid_by_payroll': 'هذا البائع أجير: تُدفع عمولته مع كشف الراتب.',
  },
};
