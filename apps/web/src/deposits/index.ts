import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

export const deposits: AreaScreens = {
  '/stock/deposits': lazy(async () => ({ default: (await import('./page.js')).Deposits })),
};
