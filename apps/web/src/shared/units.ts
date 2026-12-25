import { api } from '@zaki/contracts';
import { keyOf } from '@zaki/ui/data';
import { useQueryClient } from '@tanstack/react-query';
import { call } from '../api.js';

/** F6: the pack after this one, back to the smallest after the biggest. */
export function useNextUnit() {
  const cache = useQueryClient();
  return async (
    productId: string,
    packagingId: string | undefined,
  ): Promise<api.Packaging | undefined> => {
    const input = { params: { id: productId } };
    const { packagings } = await cache.fetchQuery({
      queryKey: keyOf(api.products.get, input),
      queryFn: () => call(api.products.get, input),
      staleTime: 60_000,
    });
    const at = packagings.findIndex(({ id }) => id === packagingId);
    const next = packagings[(at + 1) % packagings.length];
    return next?.id === packagingId ? undefined : next;
  };
}
