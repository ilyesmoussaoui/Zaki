import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

export const printTemplates: AreaScreens = {
  '/settings/templates': lazy(async () => ({
    default: (await import('./screen.js')).PrintTemplatesScreen,
  })),
};
