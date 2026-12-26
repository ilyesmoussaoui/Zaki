import { lazy } from 'react';
import { accounting } from './accounting/index.js';
import type { AreaScreens } from './area-screens.js';
import { clients } from './clients/index.js';
import { deposits } from './deposits/index.js';
import { lots } from './lots/index.js';
import { owner } from './owner/index.js';
import { payroll } from './payroll/index.js';
import { fiscal } from './fiscal/index.js';
import { customFields } from './custom-fields/index.js';
import { printTemplates } from './print-templates/index.js';
import { commissions } from './commissions/index.js';
import { company } from './company/index.js';
import { imports } from './imports/index.js';
import { portal } from './portal/index.js';
import { purchases } from './purchases/index.js';
import { reports } from './reports/index.js';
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
  ...payroll,
  ...commissions,
  ...purchases,
  ...imports,
  ...stock,
  ...lots,
  ...deposits,
  ...treasury,
  ...clients,
  ...owner,
  ...portal,
  ...accounting,
  ...tours,
  ...fiscal,
  ...customFields,
  ...printTemplates,
  ...company,
  ...salesReps,
  ...reports,
};
