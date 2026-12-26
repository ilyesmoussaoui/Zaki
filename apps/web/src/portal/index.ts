import { lazy } from 'react';
import type { AreaScreens } from '../area-screens.js';

export const portal: AreaScreens = {
  '/portal/orders': lazy(async () => ({
    default: (await import('./orders.js')).ReceivedOrders,
  })),
  '/portal/access': lazy(async () => ({
    default: (await import('./access.js')).PortalAccess,
  })),
  '/portal/settings': lazy(async () => ({
    default: (await import('./settings.js')).PortalSettingsScreen,
  })),
};
