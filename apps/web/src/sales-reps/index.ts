import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

export const salesReps: AreaScreens = {
  '/sales/reps': lazy(async () => ({ default: (await import('./screen.js')).SalesReps })),
};
