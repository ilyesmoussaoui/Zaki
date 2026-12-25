import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

export const stock: AreaScreens = {
  '/stock/products': lazy(async () => ({ default: (await import('./products.js')).Products })),
  '/stock/price-lists': lazy(async () => ({ default: (await import('./prices.js')).Prices })),
  '/stock/levels': lazy(async () => ({ default: (await import('./levels.js')).Levels })),
  '/stock/counts': lazy(async () => ({ default: (await import('./counts.js')).Counts })),
  '/stock/transfers': lazy(async () => ({ default: (await import('./transfers.js')).Transfers })),
  '/stock/warehouses': lazy(async () => ({
    default: (await import('./warehouses.js')).Warehouses,
  })),
};
