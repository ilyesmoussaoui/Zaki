import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

export const lots: AreaScreens = {
  '/stock/lots': lazy(async () => ({ default: (await import('./page.js')).Lots })),
};
