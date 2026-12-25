import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

export const accounting: AreaScreens = {
  '/accounting/journals': lazy(async () => ({
    default: (await import('./journals.js')).Journals,
  })),
  '/accounting/ledger': lazy(async () => ({ default: (await import('./ledger.js')).Ledger })),
  '/accounting/trial-balance': lazy(async () => ({
    default: (await import('./trial-balance.js')).TrialBalance,
  })),
  '/accounting/lettering': lazy(async () => ({
    default: (await import('./lettering.js')).Lettering,
  })),
  '/accounting/statements': lazy(async () => ({
    default: (await import('./statements.js')).Statements,
  })),
  '/accounting/periods': lazy(async () => ({ default: (await import('./periods.js')).Periods })),
  '/accounting/chart': lazy(async () => ({ default: (await import('./chart.js')).Chart })),
  '/accounting/portal': lazy(async () => ({ default: (await import('./portal.js')).Portal })),
};
