import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

export const tours: AreaScreens = {
  '/tours/today': lazy(async () => ({ default: (await import('./today.js')).Today })),
  '/tours/loadings': lazy(async () => ({ default: (await import('./loadings.js')).Loadings })),
  '/tours/reconciliations': lazy(async () => ({
    default: (await import('./reconciliations.js')).Reconciliations,
  })),
  '/tours/vans': lazy(async () => ({ default: (await import('./vans.js')).Vans })),
};
