import { sendSignal } from '../../platform/http/index.js';
import type { ApiModule } from '../../platform/kernel/index.js';
import { PORTAL_COOKIE } from './domain/access.js';
import type { OrderPortalDeps } from './ports.js';
import { clientRoutes, officeRoutes } from './routes.js';
import { ORDER_CHANGED } from './use-cases/orders.js';
import { readSession } from './use-cases/session.js';

export type { OrderPortalDeps } from './ports.js';
export { portalPreflight } from './preflight.js';

export const createOrderPortal = (deps: OrderPortalDeps): ApiModule => ({
  name: 'order-portal',
  routes: [...clientRoutes(deps), ...officeRoutes(deps)],
  portalSessions: (cookies, meta) => readSession(deps, cookies[PORTAL_COOKIE], meta),
  events: [
    {
      name: 'order-portal.tell-the-office',
      type: ORDER_CHANGED,
      // After the commit, so a screen that looks again finds the order.
      handle: ({ tenantId }) => sendSignal(deps.cache, tenantId, 'portal-orders'),
    },
  ],
});
