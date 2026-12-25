import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

export const treasury: AreaScreens = {
  '/treasury/cashboxes': lazy(async () => ({ default: (await import('./accounts.js')).Accounts })),
  '/treasury/payments': lazy(async () => ({ default: (await import('./payments.js')).Payments })),
  '/treasury/checks': lazy(async () => ({ default: (await import('./checks.js')).Checks })),
  '/treasury/expenses': lazy(async () => ({ default: (await import('./expenses.js')).Expenses })),
  '/treasury/closings': lazy(async () => ({ default: (await import('./closings.js')).Closings })),
};
