import type { Cache } from '../../../platform/cache/index.js';
import { ENTITLEMENTS_CHANNEL } from './channel.js';

export interface SnapshotCacheOptions<T> {
  readonly load: (tenantId: string) => Promise<T>;
  /**
   * How long a copy is used without asking the database again. This is the longest a change can
   * take to arrive when Redis is down, so it stays under the 5 seconds promised in SPEC.md, 5.3.
   */
  readonly maxAgeMs?: number;
  /** A monotonic clock: a change of the system time must not freeze a copy. */
  readonly clock?: () => number;
}

interface Slot<T> {
  readonly startedAt: number;
  readonly value: Promise<T>;
}

/** Keeps one copy per tenant in memory, shared by simultaneous requests. */
export class SnapshotCache<T> {
  readonly #slots = new Map<string, Slot<T>>();
  readonly #load: (tenantId: string) => Promise<T>;
  readonly #maxAgeMs: number;
  readonly #clock: () => number;

  constructor(options: SnapshotCacheOptions<T>) {
    this.#load = options.load;
    this.#maxAgeMs = options.maxAgeMs ?? 4_000;
    this.#clock = options.clock ?? (() => performance.now());
  }

  get(tenantId: string): Promise<T> {
    const known = this.#slots.get(tenantId);
    // Age counts from the start of the read, since that is the moment the copy describes.
    if (known && this.#clock() - known.startedAt < this.#maxAgeMs) return known.value;
    const slot: Slot<T> = { startedAt: this.#clock(), value: this.#load(tenantId) };
    this.#slots.set(tenantId, slot);
    // A failed read is not remembered: the next request tries again.
    slot.value.catch(() => {
      if (this.#slots.get(tenantId) === slot) this.#slots.delete(tenantId);
    });
    return slot.value;
  }

  /** A read that is under way may have missed the change, so its result is not kept either. */
  invalidate(tenantId: string): void {
    this.#slots.delete(tenantId);
  }

  listen(cache: Cache): Promise<() => Promise<void>> {
    return cache.subscribe(ENTITLEMENTS_CHANNEL, (tenantId) => {
      this.invalidate(tenantId);
    });
  }
}
