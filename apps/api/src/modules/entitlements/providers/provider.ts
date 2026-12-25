import type { SnapshotProvider } from '../../../platform/kernel/index.js';

export interface EntitlementProvider extends SnapshotProvider {
  /**
   * Throws `license.clock_rollback` when the system clock is behind the last legal record. Every
   * use case that creates a legal record calls it first, avoirs and daily closings included.
   */
  assertClock(tenantId: string, now: Date): Promise<void>;
  start(): Promise<void>;
  stop(): Promise<void>;
}
