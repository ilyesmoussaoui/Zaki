import {
  api,
  ApiError,
  isOpen,
  type Endpoint,
  type EntitlementSnapshot,
  type PermissionKey,
} from '@zaki/contracts';
import { keyOf } from '@zaki/ui/data';
import type { Access } from '@zaki/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, use, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { call, callContext, session, type Me } from './api.js';

export const ME_KEY = keyOf(session.me, {});
const RIGHTS_KEY = keyOf(session.entitlements, {});
const PORTAL_LISTS = [api.receivedOrders.list, api.receivedOrders.count, api.salesDocuments.list];

/** `null` when nobody is signed in, `undefined` while we ask. */
export function useMeQuery() {
  return useQuery<Me | null>({
    queryKey: ME_KEY,
    queryFn: async () => {
      try {
        return await call(session.me, {});
      } catch (error) {
        if (error instanceof ApiError && error.problem.code === 'auth.unauthenticated') return null;
        throw error;
      }
    },
    staleTime: Infinity,
  });
}

/** The company's rights. Fetched once, then again whenever an answer names another revision. */
export function useRightsQuery(enabled: boolean) {
  const client = useQueryClient();
  const query = useQuery<EntitlementSnapshot>({
    queryKey: RIGHTS_KEY,
    queryFn: () => call(session.entitlements, {}),
    staleTime: Infinity,
    enabled,
  });
  const known = query.data?.revision;
  const loaded = known !== undefined;
  const asked = useRef<string>(undefined);
  useEffect(() => {
    callContext.onRevision = (revision) => {
      // Once per revision: a proxy that repeats an old header must not start a loop.
      if (known === undefined || revision === known || revision === asked.current) return;
      asked.current = revision;
      void client.invalidateQueries({ queryKey: RIGHTS_KEY });
      void client.invalidateQueries({ queryKey: ME_KEY });
    };
    return () => {
      delete callContext.onRevision;
    };
  }, [client, known]);
  // A switch flipped in the console reaches an idle screen too. The stream closes every ten
  // minutes and the browser reopens it; `hello` then tells what was missed.
  useEffect(() => {
    if (!loaded || typeof EventSource === 'undefined') return;
    const stream = new EventSource('/api/v1/signals');
    const refresh = () => {
      void client.invalidateQueries({ queryKey: RIGHTS_KEY });
    };
    stream.addEventListener('hello', (event) => callContext.onRevision?.(String(event.data)));
    stream.addEventListener('signal', (event) => {
      if (event.data === 'entitlements') refresh();
      if (event.data === 'portal-orders') {
        // A client sent, changed or withdrew an order.
        for (const endpoint of PORTAL_LISTS) {
          void client.invalidateQueries({ queryKey: keyOf(endpoint) });
        }
      }
    });
    return () => {
      stream.close();
    };
  }, [client, loaded]);
  return query;
}

type Dossier = Me['dossiers'][number];
export interface Session {
  readonly me: Me;
  readonly dossier: Dossier | undefined;
  readonly openDossier: (id: string) => void;
  readonly access: Access;
  /** Whether this person may make this call now. The API decides; this only hides buttons. */
  readonly can: (endpoint: Endpoint) => boolean;
}
const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const value = use(SessionContext);
  if (!value) throw new Error('useSession outside a signed-in screen');
  return value;
}

const LIFECYCLES = ['ACTIVE', 'READ_ONLY', 'ARCHIVED'] as const;

export function permits(
  endpoint: Endpoint,
  rights: EntitlementSnapshot,
  permissions: ReadonlySet<PermissionKey>,
  impersonated: boolean,
): boolean {
  const { access } = endpoint;
  if (access.audience !== 'tenant') return false;
  // A role keeps the rights of a module the company no longer has.
  if (access.gate && !isOpen(access.gate, rights)) return false;
  if (access.permission && !permissions.has(access.permission)) return false;
  const reads = endpoint.method === 'GET';
  if (impersonated) return reads;
  const until = access.allowedUntil ?? (reads ? 'READ_ONLY' : 'ACTIVE');
  return LIFECYCLES.indexOf(rights.lifecycle) <= LIFECYCLES.indexOf(until);
}

export function SessionProvider({
  me,
  rights,
  children,
}: {
  me: Me;
  rights: EntitlementSnapshot;
  children: ReactNode;
}) {
  const client = useQueryClient();
  const storageKey = `zaki.dossier.${me.tenant.id}`;
  const [chosen, setChosen] = useState(() => localStorage.getItem(storageKey));
  const dossier =
    me.dossiers.find((item) => item.id === chosen) ??
    me.dossiers.find((item) => item.isDefault) ??
    me.dossiers[0];
  // Before any child renders, because their first queries already belong to this company.
  if (dossier) callContext.dossierId = dossier.id;
  else delete callContext.dossierId;

  const value = useMemo<Session>(() => {
    const permissions = new Set(dossier?.permissions);
    return {
      me,
      dossier,
      access: { snapshot: rights, permissions },
      can: (endpoint) => permits(endpoint, rights, permissions, me.impersonation !== null),
      openDossier: (id) => {
        localStorage.setItem(storageKey, id);
        callContext.dossierId = id;
        setChosen(id);
        // Nothing of the previous company may stay on screen.
        client.removeQueries({
          predicate: ({ queryKey }) => queryKey[0] !== ME_KEY[0] && queryKey[0] !== RIGHTS_KEY[0],
        });
      },
    };
  }, [client, dossier, me, rights, storageKey]);
  return <SessionContext value={value}>{children}</SessionContext>;
}
