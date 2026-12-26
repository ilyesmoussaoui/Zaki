import type { TourDetail, vanTours } from '@zaki/contracts';
import { z } from 'zod';
import { recordAudit, type Prisma, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  inDossier,
  type DossierContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import {
  D,
  dateColumn,
  dateText,
  invalidField,
  pageOf,
  text4,
} from '../../catalog-colisage/index.js';
import { VAN_DOCUMENTS, yearsOf } from '../domain/series.js';
import type { CashVanDeps } from '../ports.js';
import { lockNode } from '../repository/devices.js';
import {
  findTour,
  listTourRows,
  loadingSlip,
  lockTour,
  presentTour,
  summarise,
  type TourParts,
} from '../repository/tours.js';
import { cashOf, lockVehicle } from '../repository/vehicles.js';
import { vanDocument } from './readiness.js';

const costs = (ctx: TenantContext) => ({ showsCosts: ctx.can('inventory.cost.read') });

export async function listTours(
  tx: TenantTx,
  ctx: TenantContext,
  query: z.output<typeof vanTours.list.query>,
) {
  const { dossierId } = inDossier(ctx);
  const after = query.cursor ? decodeCursor(z.tuple([z.iso.date(), z.uuid()]), query.cursor) : null;
  const conditions: Prisma.VanTourWhereInput[] = [
    { dossierId },
    ...(query.status ? [{ status: query.status }] : []),
    ...(query.vehicleId ? [{ vehicleId: query.vehicleId }] : []),
    ...(query.driverId ? [{ driverId: query.driverId }] : []),
    ...(query.from ? [{ tourDate: { gte: dateColumn(query.from) } }] : []),
    ...(query.to ? [{ tourDate: { lte: dateColumn(query.to) } }] : []),
  ];
  if (after) {
    const day = dateColumn(after[0]);
    conditions.push({
      OR: [{ tourDate: { lt: day } }, { tourDate: day, id: { lt: after[1] } }],
    });
  }
  const rows = await listTourRows(tx, { AND: conditions }, query.limit + 1);
  const page = pageOf(
    rows,
    query.limit,
    (row) => row,
    (row) => encodeCursor([dateText(row.tourDate), row.id]),
  );
  return { items: await summarise(tx, page.items), nextCursor: page.nextCursor };
}

export const readTour = async (tx: TenantTx, ctx: TenantContext, id: string): Promise<TourDetail> =>
  presentTour(tx, await findTour(tx, inDossier(ctx), id), costs(ctx));

/**
 * The phone opens with the code of its van, so a driver may never have signed in to the office:
 * an account still waiting for its first password is enough.
 */
async function readyDriver(tx: TenantTx, dossierId: string, id: string): Promise<void> {
  const row = await tx.salesRep.findFirst({
    where: { id, dossierId },
    include: { user: { select: { status: true } } },
  });
  if (!row) throw invalidField('driverId', 'unknown');
  const reason = row.archivedAt
    ? 'archived'
    : !row.isDriver
      ? 'not_a_driver'
      : row.user?.status !== 'ACTIVE' && row.user?.status !== 'INVITED'
        ? 'no_user'
        : null;
  if (reason) throw new AppError('van.driver_not_ready', { params: { reason } });
}
async function openRoute(tx: TenantTx, dossierId: string, id: string): Promise<void> {
  const row = await tx.deliveryRoute.findFirst({ where: { id, dossierId, archivedAt: null } });
  if (!row) throw invalidField('routeId', 'unknown');
}

export async function createTour(
  deps: CashVanDeps,
  tx: TenantTx,
  ctx: TenantContext,
  body: z.output<typeof vanTours.create.body>,
): Promise<TourDetail> {
  const company = inDossier(ctx);
  const { tenantId, dossierId } = company;
  const vehicle = await lockVehicle(tx, company, body.vehicleId);
  if (vehicle.archivedAt) throw new AppError('resource.invalid_state');
  await readyDriver(tx, dossierId, body.driverId);
  if (body.routeId) await openRoute(tx, dossierId, body.routeId);
  // One at a time in the company, so two tours never take the same number.
  await deps.audit.begin(tx, company);
  const { id } = await tx.vanTour.create({
    data: {
      tenantId,
      dossierId,
      number: await nextNumber(tx, dossierId, body.tourDate.slice(0, 4)),
      vehicleId: body.vehicleId,
      driverId: body.driverId,
      routeId: body.routeId ?? null,
      tourDate: dateColumn(body.tourDate),
      createdAt: ctx.now,
    },
  });
  await recordAudit(tx, ctx, {
    action: 'van.tour.created',
    entityType: 'van_tour',
    entityId: id,
    after: body,
  });
  return readTour(tx, ctx, id);
}

/** A name for people. It is not a legal number: a cancelled tour leaves no hole to explain. */
async function nextNumber(tx: TenantTx, dossierId: string, year: string): Promise<string> {
  const prefix = `T-${year}-`;
  const last = await tx.vanTour.findFirst({
    where: { dossierId, number: { startsWith: prefix } },
    orderBy: { number: 'desc' },
    select: { number: true },
  });
  const value = Number(last?.number?.slice(prefix.length) ?? 0) + 1;
  return `${prefix}${String(value).padStart(5, '0')}`;
}

/** Counts up the version. The caller holds the row's lock or accepts the conflict. */
async function change(
  tx: TenantTx,
  tour: TourParts,
  version: number,
  data: Prisma.VanTourUncheckedUpdateManyInput,
): Promise<void> {
  const { count } = await tx.vanTour.updateMany({
    where: { id: tour.id, version },
    data: { ...data, version: { increment: 1 } },
  });
  if (count !== 1) throw new AppError('resource.version_conflict');
}
const requireStatus = (tour: TourParts, ...allowed: TourParts['status'][]): void => {
  if (!allowed.includes(tour.status)) {
    throw new AppError('resource.invalid_state', { params: { status: tour.status } });
  }
};

export async function updateTour(
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  { version, ...body }: z.output<typeof vanTours.update.body>,
): Promise<TourDetail> {
  const company = inDossier(ctx);
  const tour = await lockTour(tx, company, id);
  requireStatus(tour, 'PLANNED');
  if (body.driverId) await readyDriver(tx, company.dossierId, body.driverId);
  if (body.routeId) await openRoute(tx, company.dossierId, body.routeId);
  await change(tx, tour, version, {
    ...(body.driverId ? { driverId: body.driverId } : {}),
    ...(body.routeId === undefined ? {} : { routeId: body.routeId }),
    ...(body.tourDate ? { tourDate: dateColumn(body.tourDate) } : {}),
  });
  await recordAudit(tx, ctx, {
    action: 'van.tour.updated',
    entityType: 'van_tour',
    entityId: id,
    after: { ...body },
  });
  return readTour(tx, ctx, id);
}

/** Locks everything a tour touches, always in this order: phone, company chain, tour. */
async function hold(deps: CashVanDeps, tx: TenantTx, company: DossierContext, tourId: string) {
  const before = await findTour(tx, company, tourId);
  const node = before.nodeId ? await lockNode(tx, company.tenantId, before.nodeId) : null;
  const v = await deps.audit.begin(tx, company);
  return { tour: await lockTour(tx, company, tourId), node, v };
}
/** The van's drawer. Every van is created with one. */
const cashboxOf = ({ vehicle }: TourParts): string => {
  if (!vehicle.cashboxId) throw new Error(`Vehicle ${vehicle.id} has no cashbox`);
  return vehicle.cashboxId;
};

export async function loadTour(
  deps: CashVanDeps,
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  body: z.output<typeof vanTours.load.body>,
): Promise<TourDetail> {
  const company = inDossier(ctx);
  const planned = await findTour(tx, company, id);
  if (!(await vanDocument(tx, ctx))) throw new AppError('van.cannot_sell');
  const vehicle = await lockVehicle(tx, company, planned.vehicleId);
  const [busy] = vehicle.vanTours;
  if (busy) throw new AppError('van.busy', { params: { tour: busy.number } });
  if (!vehicle.node) throw new AppError('van.device_missing');
  const node = await lockNode(tx, company.tenantId, vehicle.node.id);
  if (node.status !== 'ACTIVE') throw new AppError('van.device_missing');
  const v = await deps.audit.begin(tx, company);
  const tour = await lockTour(tx, company, id);
  requireStatus(tour, 'PLANNED');
  await readyDriver(tx, company.dossierId, tour.driverId);

  const number = tour.number ?? '';
  for (const fiscalYear of yearsOf(dateText(tour.tourDate))) {
    for (const documentType of VAN_DOCUMENTS) {
      await deps.fiscal.openDeviceSeries(tx, v, {
        nodeId: node.id,
        documentType,
        fiscalYear,
        seriesCode: node.code,
      });
    }
  }
  if (ctx.entitlements.flags.enable_check_portfolio) {
    await deps.treasury.ensureCheckPortfolio(tx, v);
  }
  const transferId = await deps.stock.openTransfer(tx, v, {
    kind: 'VAN_LOADING',
    fromWarehouseId: body.fromWarehouseId,
    toWarehouseId: vehicle.warehouseId,
    tourId: id,
    lines: body.lines.map((line) => ({ ...line, lotId: line.lotId ?? null })),
  });
  const slip = await deps.stock.ship(tx, v, transferId);
  const cashboxId = cashboxOf(tour);
  if (body.float && D(body.float.amount).gt(0)) {
    await deps.treasury.moveCash(tx, v, {
      fromAccountId: body.float.fromCashboxId,
      toAccountId: cashboxId,
      amount: body.float.amount,
      reference: number,
      label: `Fonds de caisse, tournée ${number}`,
    });
  }
  const openingCash = text4(await cashOf(tx, cashboxId));
  await change(tx, tour, body.version, { status: 'LOADED', nodeId: node.id, openingCash });
  await recordAudit(tx, ctx, {
    action: 'van.tour.loaded',
    entityType: 'van_tour',
    entityId: id,
    after: { slip: slip.number, lines: body.lines.length, openingCash },
  });
  return readTour(tx, ctx, id);
}

export async function cancelTour(
  deps: CashVanDeps,
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  body: z.output<typeof vanTours.cancel.body>,
): Promise<TourDetail> {
  const { tour, v } = await hold(deps, tx, inDossier(ctx), id);
  requireStatus(tour, 'PLANNED', 'LOADED');
  if (tour.status === 'LOADED') {
    const slip = await loadingSlip(tx, id);
    if (!slip) throw new Error(`Tour ${id} was loaded without a slip`);
    // Nothing of it arrived in the van, so all of it goes back.
    await deps.stock.receive(tx, v, { transferId: slip.id, lines: [], missing: 'SEND_BACK' });
    const float = await cashOf(tx, cashboxOf(tour));
    if (float.gt(0)) {
      if (!body.toCashboxId) throw invalidField('toCashboxId', 'required');
      await deps.treasury.moveCash(tx, v, {
        fromAccountId: cashboxOf(tour),
        toAccountId: body.toCashboxId,
        amount: text4(float),
        reference: tour.number,
        label: `Tournée ${tour.number ?? ''} annulée`,
      });
    }
  }
  await change(tx, tour, body.version, { status: 'CANCELLED' });
  await recordAudit(tx, ctx, {
    action: 'van.tour.cancelled',
    entityType: 'van_tour',
    entityId: id,
    before: { status: tour.status },
  });
  return readTour(tx, ctx, id);
}

export { change as changeTour, cashboxOf, hold as holdTour };
