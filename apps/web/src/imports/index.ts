import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

export const imports: AreaScreens = {
  '/import/files': lazy(async () => ({ default: (await import('./page.js')).ImportFiles })),
  '/import/landed-costs': lazy(async () => ({
    default: (await import('./landed-costs.js')).LandedCosts,
  })),
};
