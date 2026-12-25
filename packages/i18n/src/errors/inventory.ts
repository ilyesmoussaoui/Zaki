import type { Catalogs } from '../translate.js';

const fr = {
  'errors.inventory.insufficient_stock': 'Le stock ne suffit pas.',
} as const;

export const inventoryErrorMessages: Catalogs<typeof fr> = {
  fr,
  ar: {
    'errors.inventory.insufficient_stock': 'المخزون غير كاف.',
  },
};
