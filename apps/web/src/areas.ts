import { lazy, type ComponentType } from 'react';
import { accounting } from './accounting/index.js';
import type { AreaScreens } from './area-screens.js';
import { clients } from './clients/index.js';
import { sales } from './sales/index.js';

const settings: AreaScreens = {
  '/settings/account': lazy(async () => ({
    default: (await import('./screens/account.js')).AccountScreen,
  })),
  '/settings/workstation': lazy(async () => ({
    default: (await import('./screens/workstation.js')).WorkstationScreen,
  })),
  '/settings/users': lazy(async () => ({
    default: (await import('./screens/users.js')).UsersScreen,
  })),
  '/settings/roles': lazy(async () => ({
    default: (await import('./screens/roles.js')).RolesScreen,
  })),
};

/** One line per area. A page without a screen here says when it comes. */
export const SCREENS: Readonly<Partial<Record<string, ComponentType>>> = {
  ...settings,
  ...sales,
  ...clients,
  ...accounting,
};
