import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

export const owner: AreaScreens = {
  '/owner/dashboard': lazy(async () => ({
    default: (await import('./dashboard.js')).Dashboard,
  })),
  '/owner/alerts': lazy(async () => ({
    default: (await import('./alerts.js')).Alerts,
  })),
};
