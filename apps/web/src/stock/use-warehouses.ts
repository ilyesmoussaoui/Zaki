import { api } from '@zaki/contracts';
import { useApi } from '../api.js';

/** The depots in use. */
export function useWarehouses() {
  const query = useApi(api.warehouses.list, {});
  return query.data?.items.filter((item) => !item.isArchived) ?? [];
}
