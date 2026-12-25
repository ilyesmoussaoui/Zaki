import { createClient, platform, type Endpoint } from '@zaki/contracts';
import { createApiHooks } from '@zaki/ui/data';
import type { z } from 'zod';

export const call = createClient();
export const { useApi, useApiPages, useAction } = createApiHooks(call);

export type Administrator = z.output<typeof platform.platformMe>;

/** Reads the right from the endpoint itself, so a button and its route cannot disagree. */
export const can = (me: Administrator, endpoint: Endpoint): boolean =>
  endpoint.access.audience === 'platform' &&
  (endpoint.access.roles === undefined || endpoint.access.roles.includes(me.role));
