import { nodes } from '@zaki/contracts';
import { useQuery } from '@tanstack/react-query';
import { keyOf } from '@zaki/ui/data';
import { call } from '../api.js';

const FOLLOW_MS = 1000;
const { status } = nodes.installation;

/** What this server is, asked before anybody signs in. Followed closely during an activation. */
export function useInstallation() {
  return useQuery({
    queryKey: keyOf(status, {}),
    queryFn: () => call(status, {}),
    staleTime: Infinity,
    refetchInterval: ({ state: { data } }) =>
      data?.activation && data.activation.error === null && data.state !== 'READY'
        ? FOLLOW_MS
        : false,
  });
}
