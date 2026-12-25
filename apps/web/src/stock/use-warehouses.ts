import { api } from '@zaki/contracts';
import { useApi } from '../api.js';

/** The depots goods can still move through. */
export function useWarehouses() {
  const query = useApi(api.warehouses.list, {});
  return query.data?.items.filter((item) => !item.isArchived) ?? [];
}
