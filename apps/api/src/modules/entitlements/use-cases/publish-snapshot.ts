import type { Cache } from '../../../platform/cache/index.js';
import type { Database, PlatformTx } from '../../../platform/database/index.js';
import { AppError } from '../../../platform/kernel/index.js';
import { resolve } from '../domain/resolve.js';
import { contentHash, type PublishedSnapshot } from '../domain/snapshot.js';
import {
  insertSnapshot,
  latestSnapshot,
  loadResolutionInputs,
  lockTenant,
  tenantsWithEndedTrials,
} from '../repository.js';
import { announceChange } from '../providers/channel.js';

export interface PublishRequest {
  readonly tenantId: string;
  readonly reason: string | null;
  readonly now: Date;
}

export interface Publication {
  readonly snapshot: PublishedSnapshot;
  /** False when the configuration resolves to what is already published. */
  readonly changed: boolean;
  /**
   * Tells every API process and open screen. Call it after the commit. If it is lost, the change
   * still arrives when cached copies expire a few seconds later.
   */
  readonly announce: () => Promise<void>;
}

/**
 * Resolves the rows as they are inside `tx` and stores the result as the next version. Call it
 * after every change to a tenant's status, preset or overrides, and for each tenant of an edited
 * preset, in ascending order of tenant id.
 */
export async function publishSnapshot(
  cache: Cache,
  tx: PlatformTx,
  { tenantId, reason, now }: PublishRequest,
): Promise<Publication> {
  await lockTenant(tx, tenantId);
  const { snapshot } = resolve(await loadResolutionInputs(tx, tenantId), now);
  const { lifecycle } = snapshot;
  if (lifecycle === null) {
    throw new AppError('resource.invalid_state', { params: { reason: 'tenant_is_prospect' } });
  }
  // Without a preset every quota would be unlimited, which nobody means to sell.
  if (snapshot.preset === null) {
    throw new AppError('resource.invalid_state', { params: { reason: 'preset_required' } });
  }
  const content = { ...snapshot, lifecycle };
  const latest = await latestSnapshot(tx, tenantId);
  if (latest && latest.contentHash === contentHash(content)) {
    return { snapshot: latest.snapshot, changed: false, announce: async () => undefined };
  }
  const version = (latest?.snapshot.version ?? 0) + 1;
  const row = await insertSnapshot(tx, { ...content, tenantId, version, resolvedAt: now }, reason);
  return {
    snapshot: row.snapshot,
    changed: true,
    announce: () => announceChange(cache, tenantId),
  };
}

/**
 * Records the end of trials as new versions. Guards already apply it on time from the schedule;
 * this keeps the history complete. The worker runs it every few minutes.
 */
export async function endTrials(db: Database, cache: Cache, now: Date): Promise<string[]> {
  const due = await db.withPlatform((tx) => tenantsWithEndedTrials(tx, now));
  const failures: unknown[] = [];
  for (const tenantId of due) {
    try {
      const { announce } = await db.withPlatform((tx) =>
        publishSnapshot(cache, tx, { tenantId, reason: 'trial_ended', now }),
      );
      await announce();
    } catch (error) {
      failures.push(error);
    }
  }
  // One broken configuration must not keep the other tenants waiting.
  if (failures.length > 0) throw new AggregateError(failures, 'Some trials could not be ended');
  return due;
}
