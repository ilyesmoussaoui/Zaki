import type { TourDetail, vanTours } from '@zaki/contracts';
import { sum } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type TenantContext,
  type ValidationScope,
} from '../../../platform/kernel/index.js';
import { D, invalidField, text4, type Exact } from '../../catalog-colisage/index.js';
import type { CashVanDeps } from '../ports.js';
import { loadingSlip, type TourParts } from '../repository/tours.js';
import { cashOf } from '../repository/vehicles.js';
import { cashboxOf, changeTour, holdTour, readTour } from './tours.js';

type Body = z.output<typeof vanTours.reconcile.body>;
type Counted = NonNullable<Body['counted']>;
const key = (row: { readonly productId: string; readonly lotId?: string | null | undefined }) =>
  `${row.productId} ${row.lotId ?? ''}`;

/**
 * Bon de retour and end-of-day check. Whoever receives the van accepts the driver's count, or
 * counts again. Then the goods and the cash go back to the depot, and the van holds nothing.
 */
export async function reconcileTour(
  deps: CashVanDeps,
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  body: Body,
): Promise<TourDetail> {
  const { tour, node, v } = await holdTour(deps, tx, inDossier(ctx), id);
  if (tour.status === 'OPEN') {
    // A phone that is still in use will send the driver's own count.
    if (node?.status !== 'RETIRED') throw new AppError('van.tour_not_returned');
    if (!body.counted) throw invalidField('counted', 'required');
    await reconstruct(tx, v, tour);
  } else if (tour.status !== 'RETURNED') {
    throw new AppError('resource.invalid_state', { params: { status: tour.status } });
  }
  if (body.counted) await countAgain(tx, tour, body.counted);

  const check = await tx.tourReconciliation.findFirstOrThrow({
    where: { tourId: id },
    include: { tourReconciliationLines: true },
  });
  const comment = body.comment ?? check.comment;
  const { difference } = await deps.stock.empty(tx, v, {
    vanWarehouseId: tour.vehicle.warehouseId,
    toWarehouseId: body.toWarehouseId,
    tourId: id,
    counted: check.tourReconciliationLines.map((line) => ({
      productId: line.productId,
      lotId: line.lotId,
      quantity: text4(D(line.countedQuantity)),
    })),
    reason: comment ?? `Écart de la tournée ${tour.number ?? ''}`,
  });
  const cash = D(check.countedCash);
  // Sales that a lost phone never sent, a wrong count on the road, or centimes nobody can pay.
  const found = await deps.treasury.recordCount(tx, v, {
    accountId: cashboxOf(tour),
    counted: text4(cash),
    reference: tour.number,
    label: `de caisse de la tournée ${tour.number ?? ''}`,
  });
  if (!found.isRounding && !comment) throw invalidField('comment', 'required');
  if (cash.gt(0)) {
    await deps.treasury.moveCash(tx, v, {
      fromAccountId: cashboxOf(tour),
      toAccountId: body.toCashboxId,
      amount: text4(cash),
      reference: tour.number,
      label: `Recette de la tournée ${tour.number ?? ''}`,
    });
  }
  await tx.tourReconciliation.updateMany({
    where: { id: check.id },
    data: {
      status: 'VALIDATED',
      comment,
      chargedToDriver: body.chargedToDriver ?? '0',
      validatedById: ctx.identity.userId,
      validatedAt: ctx.now,
      version: { increment: 1 },
    },
  });
  await changeTour(tx, tour, body.version, { status: 'RECONCILED' });
  await recordAudit(tx, ctx, {
    action: 'van.tour.reconciled',
    entityType: 'van_tour',
    entityId: id,
    reason: comment,
    after: {
      cashDifference: text4(D(check.cashDifference)),
      stockDifferenceValue: text4(D(check.stockDifferenceValue)),
      foundInOffice: difference,
      cashFoundInOffice: found.difference,
      chargedToDriver: body.chargedToDriver ?? '0',
      recounted: body.counted !== undefined,
    },
  });
  return readTour(tx, ctx, id);
}

/** The phone is lost: what the van should hold comes from what did reach the office. */
async function reconstruct(tx: TenantTx, v: ValidationScope, tour: TourParts): Promise<void> {
  const own = { tenantId: v.tenantId, dossierId: v.dossierId };
  const { warehouseId } = tour.vehicle;
  const slip = await loadingSlip(tx, tour.id);
  const returns = await tx.stockMovement.findMany({
    where: {
      warehouseId,
      operation: { type: 'SALE_RETURN' },
      occurredAt: { gte: tour.startedAt ?? tour.createdAt },
    },
  });
  const held = await tx.stockLevel.findMany({ where: { warehouseId } });
  interface Row {
    readonly productId: string;
    readonly lotId: string | null;
    readonly loaded: Exact;
    readonly returned: Exact;
    readonly left: Exact;
  }
  const rows = new Map<string, Row>();
  const add = (
    place: { readonly productId: string; readonly lotId: string | null },
    more: Partial<Pick<Row, 'loaded' | 'returned' | 'left'>>,
  ) => {
    const row = rows.get(key(place));
    rows.set(key(place), {
      productId: place.productId,
      lotId: place.lotId,
      loaded: (row?.loaded ?? D('0')).plus(more.loaded ?? '0'),
      returned: (row?.returned ?? D('0')).plus(more.returned ?? '0'),
      left: (row?.left ?? D('0')).plus(more.left ?? '0'),
    });
  };
  for (const l of slip?.stockTransferLines ?? []) add(l, { loaded: D(l.receivedQuantity) });
  for (const m of returns) add(m, { returned: D(m.quantity) });
  for (const l of held) add(l, { left: D(l.quantityOnHand) });

  const costs = new Map(
    (await tx.productCost.findMany({ where: { dossierId: v.dossierId } })).map((row) => [
      row.productId,
      row.pmp,
    ]),
  );
  const cash = text4(await cashOf(tx, cashboxOf(tour)));
  const checks = await tx.payment.aggregate({
    where: { tourId: tour.id, mode: 'CHECK', direction: 'IN' },
    _sum: { amount: true },
  });
  const expectedChecks = text4(D(checks._sum.amount ?? '0'));
  const { id: reconciliationId } = await tx.tourReconciliation.create({
    data: {
      ...own,
      tourId: tour.id,
      expectedCash: cash,
      countedCash: cash,
      cashDifference: '0',
      expectedChecks,
      countedChecks: expectedChecks,
      stockDifferenceValue: '0',
      createdAt: v.now,
    },
  });
  await tx.tourReconciliationLine.createMany({
    data: [...rows.values()].map((row) => ({
      ...own,
      reconciliationId,
      productId: row.productId,
      lotId: row.lotId,
      loadedQuantity: text4(row.loaded),
      soldQuantity: text4(row.loaded.plus(row.returned).minus(row.left)),
      returnedByCustomers: text4(row.returned),
      expectedQuantity: text4(row.left),
      countedQuantity: text4(row.left),
      differenceQuantity: '0',
      unitCost: costs.get(row.productId) ?? '0',
      createdAt: v.now,
    })),
  });
}

/** Replaces the driver's figures. A product left out was not found. */
async function countAgain(tx: TenantTx, tour: TourParts, counted: Counted): Promise<void> {
  const check = await tx.tourReconciliation.findFirstOrThrow({
    where: { tourId: tour.id },
    include: { tourReconciliationLines: true },
  });
  const found = new Map<string, Exact>();
  for (const line of counted.lines) {
    found.set(key(line), (found.get(key(line)) ?? D('0')).plus(line.quantity));
  }
  const lines = check.tourReconciliationLines;
  const known = new Set(lines.map(key));
  const values: Exact[] = [];
  for (const line of lines) {
    const quantity = found.get(key(line)) ?? D('0');
    const difference = quantity.minus(D(line.expectedQuantity));
    values.push(difference.times(D(line.unitCost)));
    await tx.tourReconciliationLine.updateMany({
      where: { id: line.id },
      data: { countedQuantity: text4(quantity), differenceQuantity: text4(difference) },
    });
  }
  for (const [index, line] of counted.lines.entries()) {
    if (known.has(key(line))) continue;
    known.add(key(line));
    const quantity = text4(found.get(key(line)) ?? D('0'));
    const cost = await tx.productCost.findFirst({
      where: { dossierId: tour.dossierId, productId: line.productId },
    });
    const product = await tx.product.findFirst({ where: { id: line.productId, kind: 'GOODS' } });
    if (!product) throw invalidField(`counted.lines.${index}.productId`, 'unknown');
    values.push(D(quantity).times(D(cost?.pmp ?? '0')));
    await tx.tourReconciliationLine.create({
      data: {
        tenantId: tour.tenantId,
        dossierId: tour.dossierId,
        reconciliationId: check.id,
        productId: line.productId,
        lotId: line.lotId ?? null,
        loadedQuantity: '0',
        soldQuantity: '0',
        expectedQuantity: '0',
        countedQuantity: quantity,
        differenceQuantity: quantity,
        unitCost: cost?.pmp ?? '0',
      },
    });
  }
  await tx.tourReconciliation.updateMany({
    where: { id: check.id },
    data: {
      countedCash: text4(D(counted.cash)),
      cashDifference: text4(D(counted.cash).minus(D(check.expectedCash))),
      countedChecks: text4(D(counted.checks)),
      stockDifferenceValue: text4(sum(values)),
    },
  });
}
