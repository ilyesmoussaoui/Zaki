import type { Catalogs } from '../translate.js';

const fr = {
  'errors.inventory.insufficient_stock':
    'Le stock ne suffit pas pour {sku} au dépôt {warehouse} : il manque {missing}.',
  'errors.inventory.warehouse_archived': 'Le dépôt {warehouse} est archivé.',
  'errors.inventory.warehouse_forbidden':
    'Vous n’avez pas le droit de faire ce mouvement au dépôt {warehouse}.',
  'errors.inventory.already_reversed': 'Cette opération a déjà été annulée.',
  'errors.inventory.count_incomplete': 'Inventaire incomplet : lignes non comptées, {missing}.',
  'errors.inventory.cost_unknown':
    'Le coût de {sku} est inconnu. Saisissez d’abord son stock initial avec son coût.',
} as const;

export const inventoryErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.inventory.insufficient_stock':
      'مخزون {sku} غير كاف في المستودع {warehouse}: ينقص {missing}.',
    'errors.inventory.warehouse_archived': 'المستودع {warehouse} مؤرشف.',
    'errors.inventory.warehouse_forbidden': 'ليس لديك الحق في هذه الحركة في المستودع {warehouse}.',
    'errors.inventory.already_reversed': 'تم إلغاء هذه العملية من قبل.',
    'errors.inventory.count_incomplete': 'الجرد غير مكتمل: أسطر لم تُحسب، {missing}.',
    'errors.inventory.cost_unknown': 'تكلفة {sku} غير معروفة. أدخل أولا مخزونه الأولي مع تكلفته.',
  },
};
