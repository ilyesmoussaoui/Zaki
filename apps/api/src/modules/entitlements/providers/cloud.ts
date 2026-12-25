import type { Cache } from '../../../platform/cache/index.js';
import type { Database } from '../../../platform/database/index.js';
import { AppError } from '../../../platform/kernel/index.js';
import { effectiveSnapshot, type PublishedSnapshot } from '../domain/snapshot.js';
import { latestSnapshot } from '../repository.js';
import type { EntitlementProvider } from './provider.js';
import { SnapshotCache } from './snapshot-cache.js';

/** In the cloud the latest published version is the truth. */
export function cloudProvider(db: Database, cache: Cache): EntitlementProvider {
  const snapshots = new SnapshotCache<PublishedSnapshot>({
    load: async (tenantId) => {
      const row = await db.withTenant({ tenantId }, (tx) => latestSnapshot(tx, tenantId));
      if (!row) throw new AppError('server.unavailable', { params: { reason: 'no_snapshot' } });
      return row.snapshot;
    },
  });
  let stopListening: (() => Promise<void>) | undefined;
  return {
    current: async (tenantId, now) => effectiveSnapshot(await snapshots.get(tenantId), now),
    // Our own servers keep the time.
    assertClock: async () => undefined,
    start: async () => {
      stopListening = await snapshots.listen(cache);
    },
    stop: async () => {
      await stopListening?.();
    },
  };
}
