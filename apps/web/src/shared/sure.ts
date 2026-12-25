import type { ApiError, CallInput, CallOptions, Endpoint, ResponseOf } from '@zaki/contracts';
import { problemOf } from '@zaki/ui';
import { keyOf } from '@zaki/ui/data';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { call } from '../api.js';

const PAUSES = [600, 2000];
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The server stopped answering, perhaps after it had done the work. */
export const isAway = (error: unknown): boolean =>
  problemOf(error).code === ('server.unavailable' satisfies ApiError['problem']['code']);

/**
 * Sends an action that must happen once. While the server is away the same request goes again
 * with the same key: work that did go through is answered, not done twice.
 */
export async function sure<E extends Endpoint>(
  endpoint: E,
  input: CallInput<E>,
  options: CallOptions & { idempotencyKey: string },
): Promise<ResponseOf<E>> {
  for (let turn = 0; ; turn += 1) {
    try {
      return await call(endpoint, input, options);
    } catch (error) {
      const wait = PAUSES[turn];
      if (wait === undefined || !isAway(error)) throw error;
      await pause(wait);
    }
  }
}

/** `useAction` for money and numbered papers. Pressing the button again never does it twice. */
export function useSureAction<E extends Endpoint>(
  endpoint: E,
  {
    refresh = [],
    onDone,
  }: { refresh?: readonly Endpoint[]; onDone?: (answer: ResponseOf<E>) => void } = {},
) {
  const client = useQueryClient();
  const waiting = useRef<{ key: string; said: string } | null>(null);
  return useMutation<ResponseOf<E>, Error, CallInput<E> & { approval?: string }>({
    mutationFn: async ({ approval, ...rest }) => {
      const input = rest as CallInput<E>;
      const said = JSON.stringify([input, approval]);
      const key = waiting.current?.said === said ? waiting.current.key : crypto.randomUUID();
      waiting.current = { key, said };
      try {
        const answer = await sure(endpoint, input, {
          idempotencyKey: key,
          ...(approval ? { approval } : {}),
        });
        waiting.current = null;
        return answer;
      } catch (error) {
        if (!isAway(error)) waiting.current = null;
        throw error;
      }
    },
    onSuccess: async (answer) => {
      onDone?.(answer);
      await Promise.all(
        refresh.map((other) => client.invalidateQueries({ queryKey: keyOf(other) })),
      );
    },
  });
}
