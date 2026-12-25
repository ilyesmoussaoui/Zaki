import { api, createClient } from '@zaki/contracts';
import { createApiHooks } from '@zaki/ui/data';
import { watchedFetch } from './connection.js';

/** What every call must know about the session. Set by the session, read by the client. */
export const callContext: { dossierId?: string; onRevision?: (revision: string) => void } = {};

export const call = createClient({
  fetch: watchedFetch,
  dossierId: () => callContext.dossierId,
  onEntitlementsRevision: (revision) => callContext.onRevision?.(revision),
});
export const { useApi, useApiPages, useAction } = createApiHooks(call);

/** The client's own endpoints and shapes, by their short names. */
export const { session, users, roles } = api;
export type Me = api.Me;
export type User = api.User;
export type Role = api.Role;
