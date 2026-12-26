import type { portal } from '@zaki/contracts';
import type { DeskOrderSummary } from '../../sales-wholesale/index.js';

const FULFILLED = {
  NOT_APPLICABLE: 'CONFIRMED',
  OPEN: 'CONFIRMED',
  PARTIAL: 'PARTLY_DELIVERED',
  COMPLETE: 'DELIVERED',
  CLOSED: 'CLOSED',
} as const satisfies Record<DeskOrderSummary['fulfilment'], portal.PortalOrderState>;

/** What the client reads, from the state of the BC and whether the client withdrew it. */
export function orderState(
  order: Pick<DeskOrderSummary, 'status' | 'fulfilment'>,
  isCancelled: boolean,
): portal.PortalOrderState {
  if (isCancelled) return 'CANCELLED';
  if (order.status === 'DRAFT') return 'SENT';
  return order.status === 'VALIDATED' ? FULFILLED[order.fulfilment] : 'REFUSED';
}
