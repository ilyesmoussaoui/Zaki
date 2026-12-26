import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMemoryCache, createRedisCache, type Cache } from './index.js';

const redis = new URL(process.env.TEST_REDIS_URL ?? 'redis://localhost:6379');

/** Both implementations pass the same tests, so a test with the memory cache can be trusted. */
describe.each([
  ['memory', () => createMemoryCache()],
  [
    'redis',
    () =>
      createRedisCache({ host: redis.hostname, port: Number(redis.port || 6379) }, (error) => {
        throw error;
      }),
  ],
])('the %s cache', (_name, create) => {
  let cache: Cache;
  const key = `test:${process.pid}:${Date.now()}`;
  beforeAll(async () => {
    cache = create();
    await cache.ping();
  });
  afterAll(() => cache.close());

  it('keeps a value until it expires or is deleted', async () => {
    await cache.set(key, 'v', 1);
    expect(await cache.get(key)).toBe('v');
    await expect.poll(() => cache.get(key), { timeout: 3000 }).toBeNull();
    await cache.set(key, 'v', 60);
    await cache.delete(key);
    expect(await cache.get(key)).toBeNull();
  });
  it('counts from the first call, without extending the window', async () => {
    const counter = `${key}:n`;
    expect(await cache.increment(counter, 1)).toBe(1);
    expect(await cache.increment(counter, 60)).toBe(2);
    await expect.poll(() => cache.get(counter), { timeout: 3000 }).toBeNull();
    expect(await cache.increment(counter, 1)).toBe(1);
  });
  it('sends messages to every listener of a channel until each one leaves', async () => {
    const got: string[] = [];
    const leaveA = await cache.subscribe(key, (m) => got.push(`a:${m}`));
    const leaveB = await cache.subscribe(key, (m) => got.push(`b:${m}`));
    await cache.publish(key, '1');
    await expect.poll(() => got.length).toBe(2);
    await leaveA();
    await cache.publish(key, '2');
    await expect.poll(() => got.length).toBe(3);
    await leaveB();
    await cache.publish(key, '3');
    expect(got).toEqual(['a:1', 'b:1', 'b:2']);
  });
});

it('closes at once when Redis has gone away', async () => {
  const open = new Set<Socket>();
  const front = createServer((client) => {
    const behind = connect(Number(redis.port || 6379), redis.hostname);
    for (const socket of [client, behind]) open.add(socket.on('error', () => undefined));
    client.pipe(behind).pipe(client);
  });
  await new Promise<void>((done) => front.listen(0, '127.0.0.1', done));
  const { port } = front.address() as AddressInfo;
  const cache = createRedisCache({ host: '127.0.0.1', port }, () => undefined);
  const leave = await cache.subscribe('test:gone', () => undefined);
  await cache.ping();

  front.close();
  for (const socket of open) socket.destroy();
  await expect(cache.ping()).rejects.toThrow();
  await leave();
  await cache.close();
}, 5_000);
