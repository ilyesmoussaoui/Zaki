import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  createTenant,
  createTestDatabase,
  newId,
  type TestDatabase,
  type TestTenant,
} from '../../testing/index.js';
import type { EventHandler } from '../kernel/index.js';
import { OutboxDispatcher, publishEvent, retryDelayMs } from './index.js';

let t: TestDatabase;
let a: TestTenant;
let b: TestTenant;
let now: Date;
const errors: string[] = [];
const log = {
  info: () => undefined,
  error: (_: object, message: string) => void errors.push(message),
};

beforeAll(async () => {
  t = await createTestDatabase();
  a = await createTenant(t);
  b = await createTenant(t);
});
afterAll(() => t?.close());
beforeEach(async () => {
  // In the past, so the clock of PostgreSQL never holds a retry back.
  now = new Date(Date.now() - 3_600_000);
  errors.length = 0;
  await t.sql('DELETE FROM outbox_events');
  await t.sql('DELETE FROM units');
});

const event = (tenantId: string, aggregateId: string, type = 'test.done.v1') => ({
  tenantId,
  type,
  aggregateType: 'Test',
  aggregateId,
  payload: { total: '10.0000' },
});
const publish = async (tenant: TestTenant, type?: string) => {
  const id = await newId(t);
  await t.db.withTenant(tenant, (tx) => publishEvent(tx, event(tenant.tenantId, id, type)));
  await t.sql('UPDATE outbox_events SET available_at = $1 WHERE aggregate_id = $2', [now, id]);
  return id;
};
/** Writes one row per delivery, so a double delivery would be visible. */
const writer = (after?: () => void): EventHandler => ({
  name: 'test.writer',
  type: 'test.done.v1',
  async handle(e, tx) {
    await tx.unit.create({
      data: {
        tenantId: e.tenantId,
        code: e.id.slice(-12),
        nameFr: 'x',
        nameAr: 'x',
        dimension: 'COUNT',
      },
    });
    after?.();
  },
});
const dispatcher = (...events: EventHandler[]) =>
  new OutboxDispatcher(t.db, [{ name: 'test', events }], log, () => now);
const units = () => t.sql('SELECT tenant_id FROM units');

describe('the outbox', () => {
  it('forgets an event whose business change is rolled back', async () => {
    await expect(
      t.db.withTenant(a, async (tx) => {
        await publishEvent(tx, event(a.tenantId, await newId(t)));
        throw new Error('no');
      }),
    ).rejects.toThrow('no');
    expect(await dispatcher(writer()).drain()).toBe(0);
  });

  it('delivers in order, once, inside the tenant of the event', async () => {
    const sent = [await publish(a), await publish(b), await publish(a)];
    const got: string[] = [];
    const reader: EventHandler = {
      name: 'test.reader',
      type: 'test.done.v1',
      handle: async (e) => void got.push(e.aggregateId),
    };
    const d = dispatcher(writer(), reader);
    expect(await d.drain()).toBe(3);
    expect(await d.drain()).toBe(0);
    expect(got.filter((id) => id !== sent[1])).toEqual([sent[0], sent[2]]);
    expect((await units()).filter((u) => u.tenant_id === b.tenantId)).toHaveLength(1);
  });

  it('delivers once when several workers run', async () => {
    for (let i = 0; i < 20; i += 1) await publish(a);
    const workers = [1, 2, 3].map(() => dispatcher(writer()));
    const counts = await Promise.all(workers.map((w) => w.drain()));
    // A worker that finds the next row locked leaves the rest to the other one.
    const rest = await dispatcher(writer()).drain();
    expect(counts.reduce((x, y) => x + y, rest)).toBe(20);
    expect(await units()).toHaveLength(20);
  });

  it('undoes the work of a failed handler, waits, then tries again', async () => {
    await publish(a);
    let broken = true;
    const d = dispatcher(
      writer(() => {
        if (broken) throw new Error('printer on fire');
      }),
    );
    expect(await d.drain()).toBe(0);
    expect(await units()).toHaveLength(0);
    expect(errors).toEqual(['Event handler failed']);
    const [row] = await t.sql('SELECT attempts, last_error, processed_at FROM outbox_events');
    expect(row).toMatchObject({ attempts: 1, processed_at: null });
    expect(row?.last_error).toContain('printer on fire');

    broken = false;
    now = new Date(now.getTime() + 1_999);
    expect(await d.drain()).toBe(0);
    now = new Date(now.getTime() + 1);
    expect(await d.drain()).toBe(1);
    expect(await units()).toHaveLength(1);
  });

  it('does not let one broken event block the others', async () => {
    await publish(a, 'test.bad.v1');
    await publish(a);
    const bad: EventHandler = {
      name: 'test.bad',
      type: 'test.bad.v1',
      handle: async () => Promise.reject(new Error('bad')),
    };
    expect(await dispatcher(bad, writer()).drain()).toBe(1);
  });

  it('waits longer after each failure, up to an hour', () => {
    expect([1, 2, 3, 12, 500].map(retryDelayMs)).toEqual([2000, 4000, 8000, 3_600_000, 3_600_000]);
  });

  it('refuses two handlers with the same name', () => {
    expect(() => dispatcher(writer(), writer())).toThrow('test.writer');
  });

  it('starts, delivers and stops', async () => {
    await publish(a);
    const d = dispatcher(writer());
    d.start(10);
    await expect.poll(async () => (await units()).length).toBe(1);
    await d.stop();
  });
});
