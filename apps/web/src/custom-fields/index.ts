import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

export const customFields: AreaScreens = {
  '/settings/fields': lazy(async () => ({
    default: (await import('./screen.js')).CustomFieldsScreen,
  })),
};
