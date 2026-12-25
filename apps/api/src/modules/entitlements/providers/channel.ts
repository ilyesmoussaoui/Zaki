import type { Cache } from '../../../platform/cache/index.js';
import { sendSignal } from '../../../platform/http/index.js';

/** Carries the id of a tenant whose rights changed. The content is always read from the source. */
export const ENTITLEMENTS_CHANNEL = 'entitlements.changed';

/**
 * Tells the other processes, then the open screens. The change is already committed, so a Redis
 * failure must not fail the request: copies expire by themselves a few seconds later.
 */
export async function announceChange(cache: Cache, tenantId: string): Promise<void> {
  try {
    await cache.publish(ENTITLEMENTS_CHANNEL, tenantId);
    await sendSignal(cache, tenantId, 'entitlements');
  } catch {
    // The cache reports its own connection errors to the log.
  }
}
