import { api, createClient } from '@zaki/contracts';
import { createApiHooks } from '@zaki/ui/data';

/** The company on screen. Set by the session, read by every call. */
export const callContext: { dossierId?: string | undefined } = {};

/** The owner signs in as at the office: a session cookie, not the signature of a van. */
export const call = createClient({
  fetch: (input, init) => fetch(input, init),
  dossierId: () => callContext.dossierId,
});
export const { useApi, useApiPages, useAction } = createApiHooks(call);
export const { session } = api;
export type Me = api.Me;
