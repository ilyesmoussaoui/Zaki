import type { api } from '@zaki/contracts';
import { z } from 'zod';
import {
  decodeCursor,
  encodeCursor,
  inDossier,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { asked, countAsked } from '../domain/asked.js';
import type { OrderPortalDeps } from '../ports.js';
import { sentRows } from './orders.js';

type Received = z.input<typeof api.receivedOrder>;

const STATES = { DRAFT: 'WAITING', VALIDATED: 'CONFIRMED', DISCARDED: 'REFUSED' } as const;

export const list = (
  deps: OrderPortalDeps,
  query: z.output<typeof api.receivedOrders.list.query>,
  ctx: TenantContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const d = inDossier(ctx);
    const { items, hasMore } = await deps.desk.received(tx, d, {
      isWaiting: query.waiting === 'true',
      after: query.cursor === undefined ? undefined : decodeCursor(z.uuid(), query.cursor),
      limit: query.limit,
    });
    const rows = await sentRows(
      tx,
      d.dossierId,
      items.map((order) => order.id),
    );
    const last = items.at(-1);
    return {
      items: items.flatMap((order): Received[] => {
        const sent = rows.get(order.id);
        if (!sent) return [];
        const isDiscarded = order.status === 'DISCARDED';
        return [
          {
            id: order.id,
            state: sent.cancelledAt ? 'CANCELLED' : STATES[order.status],
            reference: order.number ?? order.draftRef ?? '',
            clientId: order.clientId,
            clientName: order.clientName,
            clientNameAr: order.clientNameAr,
            sentBy: sent.portalUser.fullName,
            phone: sent.portalUser.phone,
            sentAt: sent.sentAt.toISOString(),
            lineCount: isDiscarded ? countAsked(asked.parse(sent.asked)) : order.lineCount,
            askedTtc: sent.askedTtc.toFixed(4),
            totalTtc: isDiscarded ? sent.askedTtc.toFixed(4) : order.totalTtc,
            version: order.version,
          },
        ];
      }),
      nextCursor: last && hasMore ? encodeCursor(last.id) : null,
    };
  });

export const count = (deps: OrderPortalDeps, ctx: TenantContext) =>
  deps.db.withTenant(ctx, async (tx) => ({
    waiting: await deps.desk.waiting(tx, inDossier(ctx)),
  }));
