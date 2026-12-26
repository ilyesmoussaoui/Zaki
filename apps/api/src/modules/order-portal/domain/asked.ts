import type { portal } from '@zaki/contracts';
import { z } from 'zod';
import { D, text4, ZERO } from '../../catalog-colisage/index.js';
import type { DeskOrder } from '../../sales-wholesale/index.js';

/**
 * What a client sent, kept beside the BC: the office may change the BC before it confirms, and
 * both sides must still know what was asked.
 */
const line = z.object({
  productId: z.string(),
  packagingId: z.string(),
  name: z.string(),
  nameAr: z.string().nullable(),
  packaging: z.string(),
  packagingAr: z.string().nullable(),
  quantity: z.string(),
  isFree: z.boolean(),
  unitPriceHt: z.string(),
  discountRate: z.string(),
  lineHt: z.string(),
});
export const asked = z.object({ lines: z.array(line), deposits: z.string() });
export type Asked = z.output<typeof asked>;

type OrderView = z.input<typeof portal.portalOrder>;
type Lines = Pick<OrderView, 'lines' | 'removed'>;

export const countAsked = ({ lines }: Asked): number => lines.filter((l) => !l.isFree).length;

/** Before the office answers, and after a refusal, the client sees what it sent. */
export function asSent(sent: Asked, askedTtc: string): Lines & Pick<OrderView, 'totals'> {
  const ht = sent.lines.reduce((total, { lineHt }) => total.plus(D(lineHt)), ZERO);
  return {
    lines: sent.lines.map((l) => ({ ...l, asked: null, delivered: null })),
    removed: [],
    totals: {
      ht: text4(ht),
      tva: text4(D(askedTtc).minus(ht)),
      ttc: askedTtc,
      deposits: sent.deposits,
    },
  };
}

const keyOf = (l: { productId: string; packagingId: string }) => `${l.productId}/${l.packagingId}`;

/** What was confirmed, beside what was asked. `sent` is null for an order taken by phone. */
export function asConfirmed(order: Pick<DeskOrder, 'lines'>, sent: Asked | null): Lines {
  const open = (sent?.lines ?? []).filter((l) => !l.isFree);
  const take = (l: DeskOrder['lines'][number]): string | null => {
    if (!sent || l.isFree) return null;
    const at = open.findIndex((candidate) => keyOf(candidate) === keyOf(l));
    if (at < 0) return '0.0000';
    const [found] = open.splice(at, 1);
    return !found || D(found.quantity).eq(D(l.quantity)) ? null : found.quantity;
  };
  const lines = order.lines.map((l) => ({ ...l, asked: take(l) }));
  return { lines, removed: open };
}
