import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

export const purchases: AreaScreens = {
  '/purchases/orders': lazy(async () => ({ default: (await import('./page.js')).Orders })),
  '/purchases/receipts': lazy(async () => ({ default: (await import('./page.js')).Receipts })),
  '/purchases/invoices': lazy(async () => ({ default: (await import('./page.js')).Invoices })),
  '/purchases/suppliers': lazy(async () => ({
    default: (await import('./suppliers.js')).Suppliers,
  })),
};
