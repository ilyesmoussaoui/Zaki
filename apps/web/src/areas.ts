import { lazy, type ComponentType } from 'react';
import { accounting } from './accounting/index.js';
import { clients } from './clients/index.js';
import { sales } from './sales/index.js';

/**
 * The built screens of one area, by the path of their page in `packages/ui/src/surface.ts`.
 * Each area is a folder here with its screens, its `messages.ts` and an `index.ts` that exports
 * this record. A screen also answers the addresses under its page, such as `/sales/invoices/:id`.
 */
export type AreaScreens = Readonly<Record<string, ComponentType>>;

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
