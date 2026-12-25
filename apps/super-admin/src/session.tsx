import { ApiError, platform } from '@zaki/contracts';
import { keyOf } from '@zaki/ui/data';
import { createContext, use } from 'react';
import { useQuery } from '@tanstack/react-query';
import { call, type Administrator } from './api.js';

export const SESSION_KEY = keyOf(platform.platformSession.me, {});

/** `null` when nobody is signed in, `undefined` while we ask. */
export function useSession() {
  return useQuery<Administrator | null>({
    queryKey: SESSION_KEY,
    staleTime: Infinity,
    queryFn: async () => {
      try {
        return await call(platform.platformSession.me, {});
      } catch (error) {
        if (error instanceof ApiError && error.problem.code === 'auth.unauthenticated') return null;
        throw error;
      }
    },
  });
}

const MeContext = createContext<Administrator | null>(null);
export const MeProvider = MeContext;

export function useMe(): Administrator {
  const me = use(MeContext);
  if (!me) throw new Error('useMe outside a signed-in screen');
  return me;
}
