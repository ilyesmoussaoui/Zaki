import type { Catalogs } from '../translate.js';

const fr = {
  'errors.inventory.insufficient_stock':
    'Le stock ne suffit pas pour {sku} au dépôt {warehouse} : il manque {missing}.',
  'errors.inventory.warehouse_archived': 'Le dépôt {warehouse} est archivé.',
  'errors.inventory.warehouse_forbidden':
    'Vous n’avez pas le droit de faire ce mouvement au dépôt {warehouse}.',
} as const;

export const inventoryErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.inventory.insufficient_stock':
      'مخزون {sku} غير كاف في المستودع {warehouse}: ينقص {missing}.',
    'errors.inventory.warehouse_archived': 'المستودع {warehouse} مؤرشف.',
    'errors.inventory.warehouse_forbidden': 'ليس لديك الحق في هذه الحركة في المستودع {warehouse}.',
  },
};
