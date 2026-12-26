import { useQueryClient } from '@tanstack/react-query';
import { keyOf } from '@zaki/ui/data';
import { createContext, use } from 'react';
import { session, useAction, type Me } from './api.js';

export const MeContext = createContext<Me | null>(null);

/** The person signed in, their shop and their wholesaler. */
export function useMe(): Me {
  const me = use(MeContext);
  if (!me) throw new Error('useMe needs a person signed in');
  return me;
}

export function useLogout() {
  const client = useQueryClient();
  return useAction(session.logout, {
    onDone: () => {
      client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== session.me.id });
      client.setQueryData(keyOf(session.me, {}), null);
    },
  });
}
