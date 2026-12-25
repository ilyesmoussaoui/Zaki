import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

export const fiscal: AreaScreens = {
  '/fiscal/g50': lazy(async () => ({ default: (await import('./g50.js')).G50 })),
  '/fiscal/etat-104': lazy(async () => ({ default: (await import('./etat104.js')).Etat104 })),
  '/fiscal/statements': lazy(async () => ({
    default: (await import('./monthly.js')).MonthlyStatements,
  })),
  '/fiscal/rates': lazy(async () => ({ default: (await import('./rates.js')).Rates })),
  '/fiscal/integrity': lazy(async () => ({
    default: (await import('./integrity.js')).Integrity,
  })),
  '/fiscal/dgi-export': lazy(async () => ({ default: (await import('./packs.js')).AuditPacks })),
};
