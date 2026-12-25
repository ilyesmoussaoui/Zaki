import { lazy } from 'react';
import { accounting } from './accounting/index.js';
import type { AreaScreens } from './area-screens.js';
import { clients } from './clients/index.js';
import { fiscal } from './fiscal/index.js';
import { commissions } from './commissions/index.js';
import { company } from './company/index.js';
import { customFields } from './custom-fields/index.js';
import { printTemplates } from './print-templates/index.js';
import { purchases } from './purchases/index.js';
import { payroll } from './payroll/index.js';
import { sales } from './sales/index.js';
import { salesReps } from './sales-reps/index.js';
import { stock } from './stock/index.js';
import { tours } from './tours/index.js';
import { treasury } from './treasury/index.js';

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
export const SCREENS: Partial<AreaScreens> = {
  ...settings,
  ...sales,
  ...commissions,
  ...purchases,
  ...stock,
  ...treasury,
  ...payroll,
  ...clients,
  ...fiscal,
  ...tours,
  ...company,
  ...salesReps,
  ...accounting,
  ...customFields,
  ...printTemplates,
};
