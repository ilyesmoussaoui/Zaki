import { describe, expect, it, vi } from 'vitest';
import { createMemoryCache } from '../../../platform/cache/index.js';
import { announceChange } from './channel.js';
import { SnapshotCache } from './snapshot-cache.js';

function setup() {
  let time = 0;
  let stored = 1;
  const load = vi.fn(async () => stored);
  const cache = new SnapshotCache({ load, maxAgeMs: 4_000, clock: () => time });
  return {
    cache,
    load,
    store: (value: number) => (stored = value),
    wait: (ms: number) => (time += ms),
  };
}

describe('SnapshotCache', () => {
  it('reads once for simultaneous and following requests', async () => {
    const { cache, load } = setup();
    await Promise.all([cache.get('a'), cache.get('a'), cache.get('a')]);
    await cache.get('a');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('sees a change after four seconds without any message', async () => {
    const { cache, store, wait } = setup();
    await cache.get('a');
    store(2);
    wait(3_999);
    expect(await cache.get('a')).toBe(1);
    wait(1);
    expect(await cache.get('a')).toBe(2);
  });

  it('sees a change at once when it is announced, for that tenant only', async () => {
    const { cache, load, store } = setup();
    const redis = createMemoryCache();
    const stop = await cache.listen(redis);
    await Promise.all([cache.get('a'), cache.get('b')]);
    store(2);
    await announceChange(redis, 'a');
    expect(await cache.get('a')).toBe(2);
    expect(await cache.get('b')).toBe(1);
    expect(load).toHaveBeenCalledTimes(3);
    await stop();
  });

  it('does not keep a read that started before the change', async () => {
    const pending: ((value: number) => void)[] = [];
    const cache = new SnapshotCache({
      load: () => new Promise<number>((resolve) => pending.push(resolve)),
      clock: () => 0,
    });
    const early = cache.get('a');
    cache.invalidate('a');
    const late = cache.get('a');
    pending[1]?.(2);
    pending[0]?.(1);
    expect([await early, await late]).toEqual([1, 2]);
    expect(await cache.get('a')).toBe(2);
  });

  it('does not remember a failure', async () => {
    const load = vi.fn<() => Promise<number>>().mockRejectedValueOnce(new Error('down'));
    load.mockResolvedValueOnce(1);
    const cache = new SnapshotCache({ load, clock: () => 0 });
    await expect(cache.get('a')).rejects.toThrow('down');
    expect(await cache.get('a')).toBe(1);
  });
});

it('does not fail a committed change when Redis is down', async () => {
  const redis = { ...createMemoryCache(), publish: () => Promise.reject(new Error('down')) };
  await expect(announceChange(redis, 'a')).resolves.toBeUndefined();
});
