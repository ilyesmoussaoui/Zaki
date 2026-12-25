import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

export const commissions: AreaScreens = {
  '/sales/commissions': lazy(async () => ({
    default: (await import('./commissions.js')).Commissions,
  })),
};
