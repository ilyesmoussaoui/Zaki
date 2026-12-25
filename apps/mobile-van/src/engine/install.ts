import type { TourSection, TourSections } from '@zaki/contracts';
import { D } from '@zaki/fiscal-engine';
import { uuidv7 } from './id.js';
import type { DeviceState } from './records.js';
import type { Engine } from './writer.js';

/** One part of the preparation as the office sends it. */
export type SectionUpdate = {
  readonly [K in TourSection]: {
    readonly name: K;
    readonly hash: string;
    readonly data: TourSections[K];
  };
}[TourSection];

/** Hashes of what the phone already has, so only the rest travels. */
export const knownSections = async (engine: Engine): Promise<Record<string, string>> =>
  Object.fromEntries((await engine.db.sections.toArray()).map((s) => [s.name, s.hash]));

/**
 * Stores what the office prepared. While a tour is open the phone alone knows its stock, its
 * cash, its numbers and what clients owe, so none of those is ever overwritten from above.
 */
export async function install(engine: Engine, updates: readonly SectionUpdate[]): Promise<void> {
  const { db } = engine;
  await db.transaction('rw', db.tables, async () => {
    const before = await db.state.get('device');
    const open = before?.phase === 'OPEN';
    for (const update of updates) {
      // The plan of an open tour is fixed, except how long the phone may work alone.
      if (open && update.name === 'tour') {
        const current = await db.section('tour');
        if (!current || update.data?.id !== current.id) continue;
        await db.sections.put({
          name: 'tour',
          hash: update.hash,
          data: { ...current, mustSyncBy: update.data.mustSyncBy },
        });
        continue;
      }
      await db.sections.put(update);
    }
    const [device, tour] = await Promise.all([db.section('device'), db.section('tour')]);
    if (!device) return;

    let state: DeviceState = before ?? {
      key: 'device',
      nodeSeq: '0',
      acknowledged: '0',
      head: device.chain,
      lastInstant: new Date(0).toISOString(),
      series: {},
      cash: {
        balance: '0.0000',
        opening: '0.0000',
        lastClosedOn: null,
        zNumber: '0',
        cumulativeSalesTtc: '0.0000',
        closedThrough: device.chain.sequenceNo,
      },
      tourId: null,
      phase: null,
    };
    // A finished tour stays on screen until the office has everything and sends the next one.
    if (!open && tour && tour.id !== state.tourId && state.acknowledged === state.nodeSeq) {
      state = { ...state, tourId: null, phase: null };
    }
    await db.state.put(state);

    const clients = updates.find((u) => u.name === 'clients');
    if (clients) {
      const known = new Set((await db.clientStates.toArray()).map((c) => c.clientId));
      await db.clientStates.bulkPut(
        (clients.data as TourSections['clients'])
          .filter((c) => !open || !known.has(c.id))
          .map((c) => ({
            clientId: c.id,
            owed: c.owed,
            pendingInstruments: c.pendingInstruments,
            remaining: Object.fromEntries(c.openItems.map((i) => [i.entryId, i.remaining])),
          })),
      );
    }
  });
}

/** Rows for the stops of today's route, in order. */
export const plannedVisits = (
  engine: Engine,
  tourId: string,
  clients: TourSections['clients'],
  now: number,
) =>
  clients
    .filter((c) => c.position !== null)
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map((c, index) => ({
      id: uuidv7(now, engine.random),
      tourId,
      clientId: c.id,
      position: index + 1,
      outcome: 'PENDING' as const,
      arrivedAt: null,
      leftAt: null,
      gps: null,
      reason: null,
      soldTtc: '0.0000',
      collected: '0.0000',
    }));

/**
 * Deletes what the office has confirmed, after a tour is finished and another one is open.
 * Journals stay for a month, so a client can still get a copy.
 */
export async function prune(engine: Engine, keepDays = 31): Promise<void> {
  const { db } = engine;
  await db.transaction('rw', db.tables, async () => {
    const state = await db.state.get('device');
    if (!state) return;
    const limit = new Date(engine.now() - keepDays * 86_400_000).toISOString();
    await db.outbox
      .filter(
        (o) =>
          o.tourId !== state.tourId &&
          o.envelope.createdAt < limit &&
          D(o.nodeSeq).lte(state.acknowledged),
      )
      .delete();
    await db.journal.filter((j) => j.tourId !== state.tourId && j.at < limit).delete();
    await db.visits.filter((v) => v.tourId !== state.tourId).delete();
  });
}
