import { api } from '@zaki/contracts';
import { route, type Route } from '../../platform/kernel/index.js';

/** The kernel has already read the snapshot for this request, so the body and header agree. */
export const routes: readonly Route[] = [
  route(api.session.entitlements, async (_input, ctx) => ctx.entitlements),
];
