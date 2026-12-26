import type { portal } from '@zaki/contracts';
import { z } from 'zod';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  type PortalContext,
} from '../../../platform/kernel/index.js';
import { publishEvent } from '../../../platform/outbox/index.js';
import { AttemptLimiter } from '../../auth-rbac/index.js';
import { D, text4, toBaseQuantity, type ShelfProduct } from '../../catalog-colisage/index.js';
import type { DeskOrder, DeskOrderSummary } from '../../sales-wholesale/index.js';
import { THROTTLES } from '../domain/access.js';
import { asConfirmed, asked, asSent, countAsked, type Asked } from '../domain/asked.js';
import { orderState } from '../domain/order-state.js';
import type { OrderPortalDeps } from '../ports.js';
import { readSettings, type PortalRules } from '../repository.js';
import { availabilities, companyOf, requireClient } from './catalogue.js';

type CartLine = portal.PortalCartLine;
type Quote = z.input<typeof portal.portalQuote>;
type Problem = Quote['lines'][number]['problem'];
type OrderView = z.input<typeof portal.portalOrder>;
type Summary = z.input<typeof portal.portalOrderSummary>;

/** Read by this module alone, to tell the open screens of the office. */
export const ORDER_CHANGED = 'portal.order.changed.v1';
const cursorShape = z.tuple([z.iso.date(), z.uuid()]);

function problemOf(product: ShelfProduct, line: CartLine): Problem {
  const packaging = product.packagings.find((p) => p.id === line.packagingId);
  if (!packaging) return 'NOT_FOR_SALE';
  const base = toBaseQuantity(
    D(line.quantity),
    { baseQuantity: D(packaging.factor) },
    { allowsDecimals: product.allowsDecimals },
  );
  return base === null ? 'NOT_WHOLE' : null;
}

async function worthOf(
  deps: OrderPortalDeps,
  tx: TenantTx,
  ctx: PortalContext,
  rules: PortalRules,
  cart: readonly CartLine[],
): Promise<Quote> {
  const d = companyOf(ctx);
  const { clientId, seesAccount } = ctx.identity;
  const ids = [...new Set(cart.map((line) => line.productId))];
  const shelf = await deps.catalog.shelf(tx, {
    ids,
    hiddenFamilyIds: rules.hiddenFamilyIds,
    limit: ids.length,
  });
  const known = new Map(shelf.products.map((product) => [product.id, product]));
  const lines = cart.flatMap((line) => {
    const product = known.get(line.productId);
    return product ? [{ line, product, problem: problemOf(product, line) }] : [];
  });
  const sound = lines.filter(({ problem }) => problem === null);
  const prices = await deps.desk.price(
    tx,
    d,
    clientId,
    sound.map(({ line }) => line),
  );
  const wordOf = await availabilities(deps, tx, d, rules, shelf.products);
  const { totals } = prices;
  const missing = rules.minimumOrderHt ? D(rules.minimumOrderHt).minus(D(totals.ht)) : D('0');
  return {
    lines: lines.map((entry) => {
      const { line, product, problem } = entry;
      const price = prices.lines[sound.indexOf(entry)];
      const packaging = product.packagings.find((p) => p.id === line.packagingId);
      return {
        productId: product.id,
        packagingId: line.packagingId,
        name: product.nameFr,
        nameAr: product.nameAr,
        sku: product.sku,
        packaging: packaging?.labelFr ?? '',
        packagingAr: packaging?.labelAr ?? null,
        factor: packaging?.factor ?? '1',
        quantity: text4(D(line.quantity)),
        availability: wordOf(product),
        problem: problem ?? (price?.unitPriceHt ? null : 'NO_PRICE'),
        unitPriceHt: price?.unitPriceHt ?? null,
        discountRate: price?.discountRate ?? '0.0000',
        lineHt: price?.lineHt ?? null,
        free: [...(price?.free ?? [])],
      };
    }),
    unknown: ids.filter((id) => !known.has(id)),
    totals,
    missingHt: missing.gt(0) ? text4(missing) : null,
    // A warning only, and only for someone who may see the account.
    overCredit: seesAccount && (await isOverCredit(deps, tx, ctx, totals.ttc)),
  };
}

async function isOverCredit(
  deps: OrderPortalDeps,
  tx: TenantTx,
  ctx: PortalContext,
  ttc: string,
): Promise<boolean> {
  const { exposure } = await deps.desk.account(tx, companyOf(ctx), ctx.identity.clientId);
  return exposure.available !== null && D(ttc).gt(D(exposure.available));
}

export const quote = (
  deps: OrderPortalDeps,
  { lines }: { readonly lines: readonly CartLine[] },
  ctx: PortalContext,
): Promise<Quote> =>
  deps.db.withTenant(ctx, async (tx) =>
    worthOf(deps, tx, ctx, await readSettings(tx, ctx.identity.dossierId), lines),
  );

export async function place(
  deps: OrderPortalDeps,
  body: z.output<typeof portal.portalOrders.place.body>,
  ctx: PortalContext,
  tx: TenantTx,
): Promise<OrderView> {
  const d = companyOf(ctx);
  const { clientId, portalUserId } = ctx.identity;
  await new AttemptLimiter(deps.cache).take(THROTTLES.order, portalUserId, ctx.now);
  const rules = await readSettings(tx, d.dossierId);
  if (!rules.acceptsOrders) throw new AppError('portal.ordering_closed');
  const client = await requireClient(deps, tx, ctx);
  if (client.isBlocked || client.isArchived) throw new AppError('portal.client_blocked');

  const worth = await worthOf(deps, tx, ctx, rules, body.lines);
  const refused = new Map(worth.unknown.map((id) => [id, 'NOT_FOR_SALE']));
  const problems = new Map(
    worth.lines.flatMap((line) =>
      line.problem ? [[`${line.productId}/${line.packagingId}`, line.problem] as const] : [],
    ),
  );
  const fields = body.lines.flatMap((line, index) => {
    const code =
      refused.get(line.productId) ?? problems.get(`${line.productId}/${line.packagingId}`);
    return code === undefined ? [] : [{ path: `lines.${index}`, code: code.toLowerCase() }];
  });
  if (fields.length > 0) throw new AppError('portal.lines_unavailable', { fields });
  if (worth.missingHt && rules.minimumOrderHt) {
    throw new AppError('portal.below_minimum', {
      params: { minimum: rules.minimumOrderHt, total: worth.totals.ht },
    });
  }

  const id = await deps.desk.place(tx, d, {
    clientId,
    lines: body.lines,
    customerOrderRef: body.yourReference || null,
    deliveryAddress: body.deliveryAddress || null,
    notes: body.note || null,
  });
  const order = await deps.desk.order(tx, d, clientId, id);
  if (!order) throw new Error(`Order ${id} was just written`);
  // Compared with the BC itself, so nobody receives an order at another price than agreed.
  const actual = text4(D(order.totals.ttc).plus(D(order.totals.deposits)));
  if (!D(actual).eq(D(body.expectedTotal))) {
    throw new AppError('portal.total_changed', {
      params: { expected: text4(D(body.expectedTotal)), actual },
    });
  }
  const sent: Asked = {
    lines: order.lines.map(({ delivered: _none, ...line }) => line),
    deposits: order.totals.deposits,
  };
  await tx.portalOrder.create({
    data: {
      tenantId: d.tenantId,
      dossierId: d.dossierId,
      salesDocumentId: id,
      portalUserId,
      asked: sent,
      askedTtc: order.totals.ttc,
      sentAt: ctx.now,
      createdAt: ctx.now,
    },
  });
  await announce(tx, ctx, id, 'SENT');
  return read(deps, tx, ctx, id);
}

const announce = (
  tx: TenantTx,
  ctx: PortalContext,
  orderId: string,
  change: 'SENT' | 'CANCELLED',
) =>
  publishEvent(tx, {
    tenantId: ctx.tenantId,
    dossierId: ctx.identity.dossierId,
    type: ORDER_CHANGED,
    aggregateType: 'sales_document',
    aggregateId: orderId,
    payload: { change },
  });

// Reading ------------------------------------------------------------------------------

const ownRows = { portalUser: { select: { fullName: true, phone: true } } } as const;
export type SentRow = Prisma.PortalOrderGetPayload<{ include: typeof ownRows }>;

export async function sentRows(
  tx: TenantTx,
  dossierId: string,
  documentIds: readonly string[],
): Promise<ReadonlyMap<string, SentRow>> {
  const rows = await tx.portalOrder.findMany({
    where: { dossierId, salesDocumentId: { in: [...documentIds] } },
    include: ownRows,
  });
  return new Map(rows.map((row) => [row.salesDocumentId, row]));
}

/** Before an answer and after a refusal the BC says nothing to the client. */
const SHOWS_ASKED = new Set<portal.PortalOrderState>(['SENT', 'REFUSED', 'CANCELLED']);

function summaryOf(order: DeskOrderSummary, sent: SentRow | undefined): Summary {
  const state = orderState(order, Boolean(sent?.cancelledAt));
  const showsAsked = sent !== undefined && SHOWS_ASKED.has(state);
  return {
    id: order.id,
    state,
    reference: order.number ?? order.draftRef ?? '',
    isFromPortal: order.isFromPortal,
    date: order.date,
    sentAt: sent?.sentAt.toISOString() ?? null,
    lineCount: showsAsked ? countAsked(asked.parse(sent.asked)) : order.lineCount,
    totalTtc: showsAsked ? sent.askedTtc.toFixed(4) : order.totalTtc,
  };
}

function present(order: DeskOrder, sent: SentRow | undefined): OrderView {
  const summary = summaryOf(order, sent);
  const own = sent ? asked.parse(sent.asked) : null;
  const content =
    own && SHOWS_ASKED.has(summary.state)
      ? asSent(own, summary.totalTtc)
      : { ...asConfirmed(order, own), totals: order.totals };
  return {
    ...summary,
    ...content,
    yourReference: order.customerOrderRef,
    note: order.notes,
    deliveryAddress: order.deliveryAddress,
    sentBy: sent?.portalUser.fullName ?? null,
    refusalReason: summary.state === 'REFUSED' ? order.discardReason : null,
    deliveries: [...order.deliveries],
    canCancel: summary.state === 'SENT',
  };
}

async function read(
  deps: OrderPortalDeps,
  tx: TenantTx,
  ctx: PortalContext,
  id: string,
): Promise<OrderView> {
  const order = await deps.desk.order(tx, companyOf(ctx), ctx.identity.clientId, id);
  if (!order) throw new AppError('resource.not_found');
  return present(order, (await sentRows(tx, ctx.identity.dossierId, [id])).get(id));
}

export const get = (deps: OrderPortalDeps, id: string, ctx: PortalContext) =>
  deps.db.withTenant(ctx, (tx) => read(deps, tx, ctx, id));

export const list = (
  deps: OrderPortalDeps,
  { cursor, limit }: { readonly cursor?: string | undefined; readonly limit: number },
  ctx: PortalContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { clientId, dossierId } = ctx.identity;
    const { items, hasMore } = await deps.desk.orders(tx, companyOf(ctx), clientId, {
      after: cursor === undefined ? undefined : decodeCursor(cursorShape, cursor),
      limit,
    });
    const sent = await sentRows(
      tx,
      dossierId,
      items.map((order) => order.id),
    );
    const last = items.at(-1);
    return {
      items: items.map((order) => summaryOf(order, sent.get(order.id))),
      nextCursor: last && hasMore ? encodeCursor([last.date, last.id]) : null,
    };
  });

export const cancel = (deps: OrderPortalDeps, id: string, ctx: PortalContext) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { clientId, dossierId, fullName } = ctx.identity;
    const isDone = await deps.desk.withdraw(tx, companyOf(ctx), {
      clientId,
      orderId: id,
      reason: `Annulée par le client (${fullName})`,
    });
    // An order that is not theirs answers 404 here.
    const order = await read(deps, tx, ctx, id);
    if (!isDone) {
      if (order.state === 'CANCELLED') return order;
      throw new AppError('portal.order_already_handled');
    }
    await tx.portalOrder.updateMany({
      where: { dossierId, salesDocumentId: id },
      data: { cancelledAt: ctx.now },
    });
    await announce(tx, ctx, id, 'CANCELLED');
    return read(deps, tx, ctx, id);
  });
