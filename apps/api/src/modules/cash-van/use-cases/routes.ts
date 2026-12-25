import type { deliveryRoutes, DeliveryRoute, DeliveryRouteDetail } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type Prisma, type TenantTx } from '../../../platform/database/index.js';
import { AppError, inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import {
  alreadyExists,
  invalidField,
  notFound,
  onConstraint,
} from '../../catalog-colisage/index.js';

type Create = z.output<typeof deliveryRoutes.create.body>;
type Update = z.output<typeof deliveryRoutes.update.body>;
const weekdaysOf = (value: Prisma.JsonValue): number[] =>
  Array.isArray(value) ? value.filter((day) => typeof day === 'number') : [];

type Row = Prisma.DeliveryRouteGetPayload<object>;
const present = (row: Row, stopCount: number): DeliveryRoute => ({
  id: row.id,
  code: row.code,
  name: row.name,
  weekdays: weekdaysOf(row.weekdays),
  stopCount,
  isArchived: row.archivedAt !== null,
  version: row.version,
});

export async function listRoutes(tx: TenantTx, ctx: TenantContext) {
  const rows = await tx.deliveryRoute.findMany({
    where: { dossierId: inDossier(ctx).dossierId },
    include: { _count: { select: { deliveryRouteStops: true } } },
    orderBy: [{ archivedAt: { sort: 'asc', nulls: 'first' } }, { code: 'asc' }],
  });
  return { items: rows.map((row) => present(row, row._count.deliveryRouteStops)) };
}

export async function readRoute(
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
): Promise<DeliveryRouteDetail> {
  const row = await tx.deliveryRoute.findFirst({
    where: { id, dossierId: inDossier(ctx).dossierId },
    include: { deliveryRouteStops: { include: { partner: true }, orderBy: { position: 'asc' } } },
  });
  if (!row) throw notFound();
  return {
    ...present(row, row.deliveryRouteStops.length),
    stops: row.deliveryRouteStops.map(({ partner }) => ({
      clientId: partner.id,
      code: partner.code,
      name: partner.legalName,
      nameAr: partner.legalNameAr,
      address: partner.address,
    })),
  };
}

async function writeStops(
  tx: TenantTx,
  ctx: TenantContext,
  routeId: string,
  clientIds: readonly string[],
): Promise<void> {
  const { tenantId, dossierId } = inDossier(ctx);
  const known = await tx.customerAccount.findMany({
    where: { dossierId, partnerId: { in: [...clientIds] } },
    select: { partnerId: true },
  });
  const clients = new Set(known.map((row) => row.partnerId));
  const unknown = clientIds.findIndex((id) => !clients.has(id));
  if (unknown >= 0) throw invalidField(`stops.${unknown}`, 'unknown');
  await tx.deliveryRouteStop.deleteMany({ where: { routeId } });
  await tx.deliveryRouteStop.createMany({
    data: clientIds.map((partnerId, index) => ({
      tenantId,
      dossierId,
      routeId,
      partnerId,
      position: index + 1,
      createdAt: ctx.now,
    })),
  });
}

export async function createRoute(tx: TenantTx, ctx: TenantContext, body: Create) {
  const { tenantId, dossierId } = inDossier(ctx);
  const { id } = await onConstraint(
    tx.deliveryRoute.create({
      data: {
        tenantId,
        dossierId,
        code: body.code,
        name: body.name,
        weekdays: body.weekdays,
        createdAt: ctx.now,
      },
    }),
    { duplicate: alreadyExists('code') },
  );
  await writeStops(tx, ctx, id, body.stops);
  await recordAudit(tx, ctx, {
    action: 'van.route.created',
    entityType: 'delivery_route',
    entityId: id,
    after: body,
  });
  return readRoute(tx, ctx, id);
}

export async function updateRoute(
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  { version, name, weekdays, stops, isArchived }: Update,
) {
  const before = await readRoute(tx, ctx, id);
  const { count } = await tx.deliveryRoute.updateMany({
    where: { id, version },
    data: {
      ...(name === undefined ? {} : { name }),
      ...(weekdays === undefined ? {} : { weekdays }),
      ...(isArchived === undefined ? {} : { archivedAt: isArchived ? ctx.now : null }),
      version: { increment: 1 },
    },
  });
  if (count !== 1) throw new AppError('resource.version_conflict');
  if (stops) await writeStops(tx, ctx, id, stops);
  const after = await readRoute(tx, ctx, id);
  const audited = (r: DeliveryRouteDetail) => ({
    name: r.name,
    weekdays: r.weekdays,
    isArchived: r.isArchived,
    stops: r.stops.map((s) => s.clientId),
  });
  await recordAudit(tx, ctx, {
    action: 'van.route.updated',
    entityType: 'delivery_route',
    entityId: id,
    before: audited(before),
    after: audited(after),
  });
  return after;
}
