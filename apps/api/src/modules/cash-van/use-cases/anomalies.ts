import type { vanAnomalies, VanAnomaly } from '@zaki/contracts';
import { z } from 'zod';
import { recordAudit, type Prisma, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  inDossier,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { pageOf } from '../../catalog-colisage/index.js';

const stored = z.record(z.string(), z.string().nullable());

export async function listAnomalies(
  tx: TenantTx,
  ctx: TenantContext,
  query: z.output<typeof vanAnomalies.list.query>,
) {
  const after = query.cursor ? decodeCursor(z.uuid(), query.cursor) : null;
  const rows = await tx.syncAnomaly.findMany({
    where: {
      scopeDossierId: inDossier(ctx).dossierId,
      ...(query.status ? { status: query.status } : {}),
      ...(query.tourId ? { details: { path: ['tourId'], equals: query.tourId } } : {}),
      ...(after ? { id: { lt: after } } : {}),
    },
    orderBy: { id: 'desc' },
    take: query.limit + 1,
  });
  const page = pageOf(
    rows,
    query.limit,
    (row) => ({ row, details: stored.parse(row.details) }),
    (row) => encodeCursor(row.id),
  );
  const tours = new Map(
    (
      await tx.vanTour.findMany({
        where: { id: { in: page.items.flatMap(({ details }) => details.tourId ?? []) } },
        select: { id: true, number: true },
      })
    ).map((tour) => [tour.id, { id: tour.id, number: tour.number ?? '' }]),
  );
  const named = await namesIn(
    tx,
    page.items.map(({ details }) => details),
  );
  const labels = await labelsOf(
    tx,
    page.items.map(({ row }) => row),
  );
  const items = page.items.map(({ row, details }): VanAnomaly => {
    const { tourId, code, ...rest } = details;
    return {
      id: row.id,
      kind: row.kind,
      code: code ?? row.kind,
      status: row.status,
      tour: tours.get(tourId ?? '') ?? null,
      entity: { type: row.entityType, id: row.entityId, label: labels.get(row.entityId) ?? null },
      details: { ...rest, ...named(rest) },
      createdAt: row.createdAt.toISOString(),
      resolution: row.resolution,
      resolvedAt: row.resolvedAt?.toISOString() ?? null,
    };
  });
  return { items, nextCursor: page.nextCursor };
}

type Details = z.output<typeof stored>;

/** What the products and clients of the details are called. */
async function namesIn(tx: TenantTx, all: readonly Details[]): Promise<(of: Details) => Details> {
  const products = await tx.product.findMany({
    where: { id: { in: all.flatMap(({ productId }) => productId ?? []) } },
    select: { id: true, sku: true },
  });
  const clients = await tx.partner.findMany({
    where: { id: { in: all.flatMap(({ clientId }) => clientId ?? []) } },
    select: { id: true, legalName: true },
  });
  return ({ productId, clientId }) => {
    const sku = products.find(({ id }) => id === productId)?.sku;
    const client = clients.find(({ id }) => id === clientId)?.legalName;
    return { ...(sku ? { sku } : {}), ...(client ? { client } : {}) };
  };
}

/** The number printed on each record, so a person can find the paper. */
async function labelsOf(
  tx: TenantTx,
  rows: readonly Prisma.SyncAnomalyGetPayload<object>[],
): Promise<Map<string, string>> {
  const where = (type: string) => ({
    where: {
      id: { in: rows.filter((r) => r.entityType === type).map((r) => r.entityId) },
      number: { not: null },
    },
    select: { id: true, number: true },
  });
  const found = [
    ...(await tx.salesDocument.findMany(where('sales_document'))),
    ...(await tx.payment.findMany(where('payment'))),
    ...(await tx.stockOperation.findMany(where('stock_operation'))),
    ...(await tx.stockTransfer.findMany(where('stock_transfer'))),
    ...(await tx.vanTour.findMany(where('van_tour'))),
  ];
  return new Map(found.map((row) => [row.id, row.number ?? '']));
}

export async function resolveAnomaly(
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  { status, resolution }: z.output<typeof vanAnomalies.resolve.body>,
): Promise<null> {
  const { dossierId } = inDossier(ctx);
  const row = await tx.syncAnomaly.findFirst({ where: { id, scopeDossierId: dossierId } });
  if (!row) throw new AppError('resource.not_found');
  const { count } = await tx.syncAnomaly.updateMany({
    where: { id, status: 'OPEN' },
    data: { status, resolution, resolvedById: ctx.identity.userId, resolvedAt: ctx.now },
  });
  if (count !== 1) throw new AppError('resource.invalid_state');
  await recordAudit(tx, ctx, {
    action: 'van.anomaly.resolved',
    entityType: 'sync_anomaly',
    entityId: id,
    reason: resolution,
    after: { status, kind: row.kind },
  });
  return null;
}
