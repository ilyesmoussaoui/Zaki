import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

export const company: AreaScreens = {
  '/settings/company': lazy(async () => ({ default: (await import('./screen.js')).Company })),
};
