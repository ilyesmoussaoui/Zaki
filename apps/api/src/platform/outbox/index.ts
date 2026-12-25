import type { EventPayload, EventType } from '@zaki/contracts';
import type { Database, Prisma, TenantTx } from '../database/index.js';
import type { ApiModule, DomainEvent, EventHandler } from '../kernel/index.js';

export interface NewEvent {
  readonly tenantId: string;
  readonly dossierId?: string | null;
  /** `sales.document.validated.v1` */
  readonly type: string;
  readonly aggregateType: string;
  readonly aggregateId: string;
  /** Ids and amounts as strings. Handlers read the rest from the database. */
  readonly payload: Prisma.InputJsonValue;
}

/** Commits with the business change, so an event is neither lost nor sent for nothing. */
export async function publishEvent(tx: TenantTx, e: NewEvent): Promise<void> {
  await tx.outboxEvent.create({
    data: {
      tenantId: e.tenantId,
      scopeDossierId: e.dossierId ?? null,
      eventType: e.type,
      aggregateType: e.aggregateType,
      aggregateId: e.aggregateId,
      payload: e.payload,
    },
  });
}

/** Events that other modules rely on. Their shape is in packages/contracts/src/events.ts. */
export const publishDomainEvent = <T extends EventType>(
  tx: TenantTx,
  e: Omit<NewEvent, 'type' | 'payload'> & {
    readonly type: T;
    readonly payload: EventPayload<T>;
  },
): Promise<void> => publishEvent(tx, { ...e, payload: e.payload as Prisma.InputJsonValue });

export interface Log {
  info(details: object, message: string): void;
  error(details: object, message: string): void;
}

/** 2 s, 4 s, 8 s and so on, up to an hour. An event is never dropped. */
export const retryDelayMs = (attempts: number): number =>
  Math.min(1000 * 2 ** Math.min(attempts, 12), 60 * 60 * 1000);

export class OutboxDispatcher {
  readonly #handlers = new Map<string, EventHandler[]>();
  #stopped = true;
  #running: Promise<void> = Promise.resolve();
  #wake: (() => void) | undefined;

  constructor(
    private readonly db: Database,
    modules: readonly ApiModule[],
    private readonly log: Log,
    private readonly clock: () => Date = () => new Date(),
  ) {
    const names = new Set<string>();
    for (const handler of modules.flatMap((m) => m.events ?? [])) {
      if (names.has(handler.name)) throw new Error(`Two event handlers are named ${handler.name}`);
      names.add(handler.name);
      this.#handlers.set(handler.type, [...(this.#handlers.get(handler.type) ?? []), handler]);
    }
  }

  /** Delivers everything that is due. Returns the number of events delivered. */
  async drain(): Promise<number> {
    let delivered = 0;
    for (const tenantId of await this.db.tenantsWithPendingEvents(100)) {
      // A bounded turn, so one busy tenant cannot starve the others.
      for (let turn = 0; turn < 50; turn += 1) {
        const outcome = await this.#next(tenantId);
        if (outcome === 'empty') break;
        if (outcome === 'delivered') delivered += 1;
      }
    }
    return delivered;
  }

  async #next(tenantId: string): Promise<'delivered' | 'failed' | 'empty'> {
    const now = this.clock();
    let current: DomainEvent | undefined;
    try {
      return await this.db.withTenant({ tenantId }, async (tx) => {
        // SKIP LOCKED lets several workers run without delivering an event twice.
        const [row] = await tx.$queryRaw<{ id: string }[]>`
          SELECT id FROM outbox_events
           WHERE tenant_id = ${tenantId}::uuid AND processed_at IS NULL AND available_at <= ${now}
           ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED`;
        if (!row) return 'empty';
        const e = await tx.outboxEvent.findFirstOrThrow({ where: { id: row.id } });
        current = {
          id: e.id,
          type: e.eventType,
          tenantId,
          dossierId: e.scopeDossierId,
          aggregateType: e.aggregateType,
          aggregateId: e.aggregateId,
          payload: e.payload,
        };
        for (const handler of this.#handlers.get(e.eventType) ?? []) {
          await handler.handle(current, tx);
        }
        await tx.outboxEvent.updateMany({
          where: { id: e.id },
          data: { processedAt: now, attempts: { increment: 1 }, lastError: null },
        });
        return 'delivered';
      });
    } catch (error) {
      if (!current) throw error;
      const { id, type } = current;
      this.log.error({ err: error, tenantId, eventId: id, type }, 'Event handler failed');
      await this.db.withTenant({ tenantId }, async (tx) => {
        const e = await tx.outboxEvent.findFirstOrThrow({ where: { id } });
        await tx.outboxEvent.updateMany({
          where: { id, processedAt: null },
          data: {
            attempts: { increment: 1 },
            lastError: String(error).slice(0, 2000),
            availableAt: new Date(now.getTime() + retryDelayMs(e.attempts + 1)),
          },
        });
      });
      return 'failed';
    }
  }

  start(intervalMs = 1000): void {
    this.#stopped = false;
    this.#running = (async () => {
      while (!this.#stopped) {
        try {
          await this.drain();
        } catch (error) {
          this.log.error({ err: error }, 'Outbox pass failed');
        }
        if (this.#stopped) break;
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, intervalMs);
          this.#wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
      }
    })();
  }

  /** Waits for the event in progress. */
  async stop(): Promise<void> {
    this.#stopped = true;
    this.#wake?.();
    await this.#running;
  }
}
