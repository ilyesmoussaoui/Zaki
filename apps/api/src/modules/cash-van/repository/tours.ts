import type { Reconciliation, TourDetail, TourSummary } from '@zaki/contracts';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import { AppError, type DossierContext } from '../../../platform/kernel/index.js';
import { dateText, D, text4 } from '../../catalog-colisage/index.js';
import { presentDevice } from './devices.js';

/** A tour in one of these states still holds goods or money. */
export const UNFINISHED = ['LOADED', 'OPEN', 'RETURNED'] as const;

const parts = {
  vehicle: true,
  driver: true,
  route: { select: { id: true, name: true } },
  node: true,
} satisfies Prisma.VanTourInclude;
export type TourParts = Prisma.VanTourGetPayload<{ include: typeof parts }>;

/** Locks the tour, so that two people cannot load or empty the same van. */
export async function lockTour(
  tx: TenantTx,
  ctx: Pick<DossierContext, 'tenantId' | 'dossierId'>,
  id: string,
): Promise<TourParts> {
  await tx.$queryRaw`SELECT 1 FROM van_tours
    WHERE tenant_id = ${ctx.tenantId}::uuid AND dossier_id = ${ctx.dossierId}::uuid
      AND id = ${id}::uuid FOR UPDATE`;
  return findTour(tx, ctx, id);
}
export async function findTour(
  tx: TenantTx,
  { dossierId }: Pick<DossierContext, 'dossierId'>,
  id: string,
): Promise<TourParts> {
  const row = await tx.vanTour.findFirst({ where: { id, dossierId }, include: parts });
  if (!row) throw new AppError('resource.not_found');
  return row;
}

export const listTourRows = (
  tx: TenantTx,
  where: Prisma.VanTourWhereInput,
  take: number,
): Promise<TourParts[]> =>
  tx.vanTour.findMany({
    where,
    include: parts,
    orderBy: [{ tourDate: 'desc' }, { id: 'desc' }],
    take,
  });

/** The clients of some sectors, in the order they are visited, as the phone will list them. */
export const stopsOf = (tx: TenantTx, dossierId: string, routeIds: readonly string[]) =>
  tx.deliveryRouteStop.findMany({
    where: {
      dossierId,
      routeId: { in: [...routeIds] },
      partner: { archivedAt: null, isCustomer: true },
    },
    include: { partner: true },
    orderBy: { position: 'asc' },
  });

type Stop = Awaited<ReturnType<typeof stopsOf>>[number] & { readonly place: number };

/**
 * The clients still to be seen, by tour. A phone sends each visit as it happens and the skipped
 * ones when it comes back, so until then the rest is read from the sector.
 */
async function stopsAhead(
  tx: TenantTx,
  rows: readonly TourParts[],
): Promise<ReadonlyMap<string, readonly Stop[]>> {
  const ahead = rows.flatMap(({ id, routeId, dossierId, status }) =>
    routeId && (status === 'PLANNED' || status === 'LOADED' || status === 'OPEN')
      ? [{ id, routeId, dossierId }]
      : [],
  );
  const [first] = ahead;
  if (!first) return new Map();
  const stops = await stopsOf(tx, first.dossierId, [...new Set(ahead.map((row) => row.routeId))]);
  const seen = new Set(
    (
      await tx.tourVisit.findMany({
        where: { tourId: { in: ahead.map((row) => row.id) } },
        select: { tourId: true, partnerId: true },
      })
    ).map((visit) => `${visit.tourId} ${visit.partnerId}`),
  );
  return new Map(
    ahead.map(({ id, routeId }) => [
      id,
      stops
        .filter((stop) => stop.routeId === routeId)
        .map((stop, index) => ({ ...stop, place: index + 1 }))
        .filter((stop) => !seen.has(`${id} ${stop.partnerId}`)),
    ]),
  );
}

/** The figures of a list, read once for the whole page. */
export async function summarise(tx: TenantTx, rows: readonly TourParts[]): Promise<TourSummary[]> {
  const ids = rows.map((row) => row.id);
  const inTours = { tourId: { in: ids } };
  const visits = await tx.tourVisit.groupBy({
    by: ['tourId', 'outcome'],
    where: inTours,
    _count: true,
  });
  const sales = await tx.salesDocument.groupBy({
    by: ['tourId'],
    where: { ...inTours, status: 'VALIDATED', channel: 'VAN' },
    _sum: { totalTtc: true },
  });
  const receipts = await tx.payment.groupBy({
    by: ['tourId'],
    where: { ...inTours, direction: 'IN' },
    _sum: { amount: true },
  });
  const anomalies = await tx.syncAnomaly.findMany({
    where: { status: 'OPEN', OR: ids.map((id) => ({ details: { path: ['tourId'], equals: id } })) },
    select: { details: true },
  });
  const ahead = await stopsAhead(tx, rows);
  const total = (value: { toFixed(): string } | null | undefined) => text4(D(value ?? '0'));
  return rows.map((row) => {
    const own = visits.filter((v) => v.tourId === row.id);
    const count = (of: typeof own) => of.reduce((sum, v) => sum + v._count, 0);
    return {
      id: row.id,
      number: row.number ?? '',
      status: row.status,
      tourDate: dateText(row.tourDate),
      vehicle: { id: row.vehicle.id, plate: row.vehicle.plate, label: row.vehicle.label },
      driver: { id: row.driver.id, fullName: row.driver.fullName },
      route: row.route,
      visitsDone: count(own.filter((v) => v.outcome !== 'PENDING' && v.outcome !== 'SKIPPED')),
      visitsPlanned: count(own) + (ahead.get(row.id)?.length ?? 0),
      soldTtc: total(sales.find((s) => s.tourId === row.id)?._sum.totalTtc),
      collected: total(receipts.find((r) => r.tourId === row.id)?._sum.amount),
      openAnomalies: anomalies.filter(
        (a) => (a.details as { tourId?: string } | null)?.tourId === row.id,
      ).length,
      version: row.version,
    };
  });
}

export async function presentTour(
  tx: TenantTx,
  row: TourParts,
  options: { readonly showsCosts: boolean },
): Promise<TourDetail> {
  const [summary] = await summarise(tx, [row]);
  if (!summary) throw new Error('A tour has a summary');
  const visits = await tx.tourVisit.findMany({
    where: { tourId: row.id },
    include: { partner: { select: { id: true, code: true, legalName: true } } },
    orderBy: { position: 'asc' },
  });
  const ahead = (await stopsAhead(tx, [row])).get(row.id) ?? [];
  return {
    ...summary,
    device: row.node && presentDevice(row.node),
    openingCash: text4(D(row.openingCash)),
    odometer: { start: row.odometerStart, end: row.odometerEnd },
    startedAt: row.startedAt?.toISOString() ?? null,
    returnedAt: row.returnedAt?.toISOString() ?? null,
    loading: await loadingOf(tx, row.id),
    visits: [
      ...ahead.map((stop) => ({
        id: stop.id,
        client: { id: stop.partnerId, code: stop.partner.code, name: stop.partner.legalName },
        position: stop.place,
        outcome: 'PENDING' as const,
        reason: null,
        arrivedAt: null,
        leftAt: null,
        gps: null,
      })),
      ...visits.map((v) => ({
        id: v.id,
        client: { id: v.partner.id, code: v.partner.code, name: v.partner.legalName },
        position: v.position,
        outcome: v.outcome,
        reason: v.noSaleReason,
        arrivedAt: v.arrivedAt?.toISOString() ?? null,
        leftAt: v.leftAt?.toISOString() ?? null,
        gps:
          v.latitude !== null && v.longitude !== null
            ? { latitude: v.latitude, longitude: v.longitude, accuracyM: v.gpsAccuracyM }
            : null,
      })),
    ].sort((a, b) => a.position - b.position),
    reconciliation: await reconciliationOf(tx, row.id, options.showsCosts),
  };
}

const goods = {
  product: { select: { sku: true, nameFr: true, nameAr: true, baseUnit: true } },
  lot: { select: { lotNumber: true, expiryDate: true } },
} as const;

/** The loading slip of a tour, with everything the phone and the office show about it. */
export const loadingSlip = (tx: TenantTx, tourId: string) =>
  tx.stockTransfer.findFirst({
    where: { tourId, kind: 'VAN_LOADING', number: { not: null } },
    include: {
      fromWarehouse: { select: { id: true, code: true, name: true } },
      stockTransferLines: {
        include: { ...goods, packaging: { select: { nameFr: true, nameAr: true } } },
        orderBy: { lineNo: 'asc' },
      },
    },
  });

async function loadingOf(tx: TenantTx, tourId: string): Promise<TourDetail['loading']> {
  const slip = await loadingSlip(tx, tourId);
  if (!slip) return null;
  const isChecked = slip.status === 'RECEIVED' || slip.status === 'PARTIALLY_RECEIVED';
  return {
    transferId: slip.id,
    number: slip.number ?? '',
    from: slip.fromWarehouse,
    lines: slip.stockTransferLines.map((l) => ({
      productId: l.productId,
      sku: l.product.sku,
      nameFr: l.product.nameFr,
      nameAr: l.product.nameAr,
      packagingId: l.packagingId,
      packaging: l.packaging.nameFr,
      packagingAr: l.packaging.nameAr,
      packagingQuantity: text4(D(l.packagingQuantity)),
      quantity: text4(D(l.quantity)),
      received: isChecked ? text4(D(l.receivedQuantity)) : null,
      lotId: l.lotId,
      lotNumber: l.lot?.lotNumber ?? null,
    })),
  };
}

async function reconciliationOf(
  tx: TenantTx,
  tourId: string,
  showsCosts: boolean,
): Promise<Reconciliation | null> {
  const row = await tx.tourReconciliation.findFirst({
    where: { tourId },
    include: { tourReconciliationLines: { include: goods } },
  });
  if (!row) return null;
  const amount = (value: { toFixed(): string }) => text4(D(value));
  return {
    id: row.id,
    status: row.status,
    cash: {
      expected: amount(row.expectedCash),
      counted: amount(row.countedCash),
      difference: amount(row.cashDifference),
    },
    checks: { expected: amount(row.expectedChecks), counted: amount(row.countedChecks) },
    ...(showsCosts ? { stockDifferenceValue: amount(row.stockDifferenceValue) } : {}),
    chargedToDriver: amount(row.chargedToDriver),
    comment: row.comment,
    lines: row.tourReconciliationLines
      .map((l) => ({
        productId: l.productId,
        sku: l.product.sku,
        nameFr: l.product.nameFr,
        nameAr: l.product.nameAr,
        lotId: l.lotId,
        lotNumber: l.lot?.lotNumber ?? null,
        unit: l.product.baseUnit.nameFr,
        loaded: amount(l.loadedQuantity),
        sold: amount(l.soldQuantity),
        free: amount(l.freeQuantity),
        returned: amount(l.returnedByCustomers),
        expected: amount(l.expectedQuantity),
        counted: amount(l.countedQuantity),
        difference: amount(l.differenceQuantity),
      }))
      .sort((a, b) => a.sku.localeCompare(b.sku)),
    validatedAt: row.validatedAt?.toISOString() ?? null,
  };
}
