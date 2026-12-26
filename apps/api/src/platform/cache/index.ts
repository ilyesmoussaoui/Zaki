import { Redis } from 'ioredis';

/** Redis is a cache and a messenger, never a source of truth. Losing it loses no data. */
export interface Cache {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  delete(key: string): Promise<void>;
  /** Adds one and returns the count. The key expires `ttlSeconds` after the first call. */
  increment(key: string, ttlSeconds: number): Promise<number>;
  publish(channel: string, message: string): Promise<void>;
  /** Returns a function that unsubscribes. */
  subscribe(channel: string, listener: Listener): Promise<() => Promise<void>>;
  ping(): Promise<void>;
  close(): Promise<void>;
}
type Listener = (message: string) => void;

/** Many listeners share one Redis subscription per channel. */
class Listeners {
  readonly #byChannel = new Map<string, Set<Listener>>();
  /** True when this is the first listener of the channel. */
  add(channel: string, listener: Listener): boolean {
    const set = this.#byChannel.get(channel);
    if (set) return (set.add(listener), false);
    this.#byChannel.set(channel, new Set([listener]));
    return true;
  }
  /** True when no listener is left. */
  remove(channel: string, listener: Listener): boolean {
    const set = this.#byChannel.get(channel);
    if (!set?.delete(listener) || set.size > 0) return false;
    return this.#byChannel.delete(channel);
  }
  emit(channel: string, message: string): void {
    for (const listener of [...(this.#byChannel.get(channel) ?? [])]) listener(message);
  }
}

export function createRedisCache(
  options: { host: string; port: number; password?: string },
  onError: (error: Error) => void,
): Cache {
  const redis = new Redis({ ...options, maxRetriesPerRequest: 2, lazyConnect: false });
  const subscriber = redis.duplicate({ maxRetriesPerRequest: null });
  const listeners = new Listeners();
  redis.on('error', onError);
  subscriber.on('error', onError);
  subscriber.on('message', (channel: string, message: string) => listeners.emit(channel, message));

  return {
    get: (key) => redis.get(key),
    async set(key, value, ttl) {
      await redis.set(key, value, 'EX', ttl);
    },
    async delete(key) {
      await redis.del(key);
    },
    async increment(key, ttl) {
      const [count] = (await redis.multi().incr(key).expire(key, ttl, 'NX').exec()) ?? [];
      if (!count || count[0]) throw count?.[0] ?? new Error('Redis transaction was discarded');
      return Number(count[1]);
    },
    async publish(channel, message) {
      await redis.publish(channel, message);
    },
    async subscribe(channel, listener) {
      if (listeners.add(channel, listener)) await subscriber.subscribe(channel);
      return async () => {
        if (!listeners.remove(channel, listener)) return;
        // Not awaited: without Redis the answer never comes, and nobody listens any more.
        subscriber.unsubscribe(channel).catch(() => undefined);
      };
    },
    async ping() {
      await redis.ping();
    },
    async close() {
      // `quit` waits for an answer, so it is only for a connection that is up.
      await Promise.all(
        [redis, subscriber].map((c) => (c.status === 'ready' ? c.quit() : c.disconnect())),
      );
    },
  };
}

/** For tests. Same behaviour, one process. */
export function createMemoryCache(clock: () => number = Date.now): Cache {
  const values = new Map<string, { value: string; until: number }>();
  const listeners = new Listeners();
  const live = (key: string) => {
    const entry = values.get(key);
    if (entry && entry.until > clock()) return entry;
    values.delete(key);
    return undefined;
  };
  return {
    get: async (key) => live(key)?.value ?? null,
    set: async (key, value, ttl) => void values.set(key, { value, until: clock() + ttl * 1000 }),
    delete: async (key) => void values.delete(key),
    async increment(key, ttl) {
      const entry = live(key) ?? { value: '0', until: clock() + ttl * 1000 };
      const count = Number(entry.value) + 1;
      values.set(key, { ...entry, value: String(count) });
      return count;
    },
    publish: async (channel, message) => listeners.emit(channel, message),
    async subscribe(channel, listener) {
      listeners.add(channel, listener);
      return async () => void listeners.remove(channel, listener);
    },
    ping: async () => undefined,
    close: async () => values.clear(),
  };
}
