import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

const page = () => import('./page.js');
export const sales: AreaScreens = {
  '/sales/quotes': lazy(async () => ({ default: (await page()).Quotes })),
  '/sales/orders': lazy(async () => ({ default: (await page()).Orders })),
  '/sales/deliveries': lazy(async () => ({ default: (await page()).Deliveries })),
  '/sales/invoices': lazy(async () => ({ default: (await page()).Invoices })),
  '/sales/credit-notes': lazy(async () => ({ default: (await page()).CreditNotes })),
};
