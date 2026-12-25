import { lazy } from 'react';
import type { AreaScreens } from '../areas.js';

export const clients: AreaScreens = {
  '/clients/directory': lazy(async () => ({
    default: (await import('./directory.js')).Directory,
  })),
  '/clients/statements': lazy(async () => ({
    default: (await import('./statements.js')).Statements,
  })),
  '/clients/verifications': lazy(async () => ({
    default: (await import('./verifications.js')).Verifications,
  })),
};
