import type { Catalogs } from '../translate.js';

const fr = {
  'errors.fiscal.date_regression': 'La date précède celle du dernier document de la série.',
  'errors.fiscal.series_closed': 'Cette série de numéros est fermée.',
  'errors.fiscal.period_filed': 'La déclaration de ce mois est déjà déposée.',
} as const;

export const fiscalErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.fiscal.date_regression': 'التاريخ سابق لتاريخ آخر وثيقة في السلسلة.',
    'errors.fiscal.series_closed': 'سلسلة الأرقام هذه مغلقة.',
    'errors.fiscal.period_filed': 'تم إيداع تصريح هذا الشهر.',
  },
};
