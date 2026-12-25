import type { CallInput, Endpoint, ResponseOf } from '@zaki/contracts';
import { keyOf } from '@zaki/ui/data';
import { useQuery } from '@tanstack/react-query';
import { call } from '../api.js';

type ItemOf<E extends Endpoint> = ResponseOf<E> extends { items: (infer Item)[] } ? Item : never;

/** Every page of a list at once, for a sheet that is filled in or edited as a whole. */
export function useAllPages<E extends Endpoint>(
  endpoint: E,
  input: CallInput<E>,
  { enabled = true }: { enabled?: boolean } = {},
) {
  return useQuery<ItemOf<E>[]>({
    queryKey: [...keyOf(endpoint, input), 'all'],
    enabled,
    queryFn: async ({ signal }) => {
      const items: ItemOf<E>[] = [];
      let cursor: string | null = null;
      do {
        const query: object = (input as { query?: object }).query ?? {};
        const page = (await call(
          endpoint,
          {
            ...(input as object),
            query: { ...query, limit: 100, ...(cursor ? { cursor } : {}) },
          } as CallInput<E>,
          { signal },
        )) as { items: ItemOf<E>[]; nextCursor: string | null };
        items.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor !== null);
      return items;
    },
  });
}
