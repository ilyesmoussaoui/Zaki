import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

export const reports: AreaScreens = {
  '/reports/sales': lazy(async () => ({ default: (await import('./sales.js')).SalesReport })),
  '/reports/margins': lazy(async () => ({ default: (await import('./margins.js')).MarginReport })),
};
