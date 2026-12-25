import type { TenantTx } from '../../../platform/database/index.js';
import type { ValidationScope } from '../../../platform/kernel/index.js';
import {
  D,
  dateColumn,
  findProducts,
  invalidField,
  text4,
  toBaseQuantity,
  ZERO,
  type Exact,
} from '../../catalog-colisage/index.js';
import type { ImportedOperation, StockAnomaly, VanStock } from '../contract.js';
import type { InventoryDeps } from '../ports.js';
import * as repo from '../repository.js';
import { requireAccess } from './access.js';
import { post, type Move } from './ledger.js';
import {
  lockTransfer,
  openTransfer,
  receiveTransfer,
  shipTransfer,
  type DraftLine,
} from './transfers.js';

const goodsKey = (line: { readonly productId: string; readonly lotId: string | null }) =>
  `${line.productId} ${line.lotId ?? ''}`;

export const vanStock = (deps: InventoryDeps): VanStock => ({
  async openTransfer(tx, ctx, transfer) {
    const { fromWarehouseId, toWarehouseId } = transfer;
    await requireAccess(tx, ctx, [
      { warehouseId: fromWarehouseId, right: 'canIssue' },
      { warehouseId: toWarehouseId, right: null },
    ]);
    const products = new Map(
      (
        await findProducts(
          tx,
          transfer.lines.map((line) => line.productId),
        )
      ).map((row) => [row.id, row]),
    );
    const lines = transfer.lines.map((line, index): DraftLine => {
      const fail = (field: string, code: string) => invalidField(`lines.${index}.${field}`, code);
      const product = products.get(line.productId);
      if (product?.kind !== 'GOODS') throw fail('productId', 'unknown');
      const packaging = product.productPackagings.find((row) => row.id === line.packagingId);
      if (!packaging) throw fail('packagingId', 'unknown');
      const base = toBaseQuantity(
        D(line.quantity),
        { baseQuantity: D(packaging.baseQuantity) },
        product.baseUnit,
      );
      if (!base?.gt(0)) throw fail('quantity', base ? 'not_positive' : 'not_whole');
      return {
        productId: line.productId,
        packagingId: line.packagingId,
        lotId: line.lotId,
        packagingQuantity: text4(D(line.quantity)),
        quantity: text4(base),
      };
    });
    return openTransfer(tx, ctx, { ...transfer, lines });
  },

  async ship(tx, v, transferId) {
    const { number } = await shipTransfer(deps, tx, v, transferId, null);
    if (number === null) throw new Error('A shipped transfer has a number');
    return { number };
  },

  async receive(tx, v, { transferId, lines, missing }) {
    const transfer = await lockTransfer(tx, v, transferId);
    // One product may stand on several lines: cartons, then loose bottles.
    const counted = lines.map((line) => ({ ...line, left: D(line.quantity) }));
    const arrivals = transfer.stockTransferLines.map((line) => {
      let open = D(line.quantity).minus(D(line.receivedQuantity));
      let taken = ZERO;
      let reason: string | undefined;
      for (const row of counted) {
        if (goodsKey(row) !== goodsKey(line)) continue;
        const part = row.left.lt(open) ? row.left : open;
        row.left = row.left.minus(part);
        open = open.minus(part);
        taken = taken.plus(part);
        reason ??= row.reason;
      }
      return { lineId: line.id, quantity: text4(taken), discrepancyReason: reason };
    });
    const extra = counted.findIndex((row) => row.left.gt(0));
    if (extra >= 0) throw invalidField(`lines.${extra}.quantity`, 'more_than_sent');
    await receiveTransfer(deps, tx, v, transferId, { version: null, lines: arrivals, missing });
  },

  importOperation: (tx, v, operation) => importOperation(deps, tx, v, operation),

  async empty(tx, v, { vanWarehouseId, toWarehouseId, tourId, counted, reason }) {
    await requireAccess(tx, v, [
      { warehouseId: vanWarehouseId, right: 'canIssue' },
      { warehouseId: toWarehouseId, right: 'canReceive' },
    ]);
    const held = await tx.stockLevel.findMany({
      where: { warehouseId: vanWarehouseId, quantityOnHand: { not: 0 } },
      orderBy: { id: 'asc' },
    });
    const places = new Map<
      string,
      { productId: string; lotId: string | null; said: Exact; found: Exact }
    >();
    for (const row of held) {
      places.set(goodsKey(row), {
        productId: row.productId,
        lotId: row.lotId,
        said: D(row.quantityOnHand),
        found: ZERO,
      });
    }
    for (const [index, row] of counted.entries()) {
      const quantity = D(row.quantity);
      if (quantity.lt(0)) throw invalidField(`counted.${index}.quantity`, 'not_positive');
      const place = places.get(goodsKey(row)) ?? { ...row, said: ZERO, found: ZERO };
      places.set(goodsKey(row), { ...place, found: place.found.plus(quantity) });
    }

    const differences = [...places.values()].flatMap(
      ({ productId, lotId, said, found }): Move[] => {
        const quantity = found.minus(said);
        if (quantity.isZero()) return [];
        return [
          { warehouseId: vanWarehouseId, productId, lotId, quantity, costing: { kind: 'CURRENT' } },
        ];
      },
    );
    let difference = ZERO;
    for (const [type, moves] of [
      ['ADJUSTMENT', differences.filter((move) => move.quantity.gt(0))],
      ['LOSS', differences.filter((move) => move.quantity.lt(0))],
    ] as const) {
      if (moves.length === 0) continue;
      const { steps } = await post(deps, tx, v, { type, date: v.fiscalDate, reason }, moves);
      difference = steps.reduce((sum, step) => sum.plus(step.value), difference);
    }

    const back = [...places.values()].filter(({ found }) => found.gt(0));
    if (back.length === 0) return { transferId: null, difference: text4(difference) };
    const products = await findProducts(
      tx,
      back.map((row) => row.productId),
    );
    const transferId = await openTransfer(tx, v, {
      kind: 'VAN_RETURN',
      fromWarehouseId: vanWarehouseId,
      toWarehouseId,
      tourId,
      lines: back.map(({ productId, lotId, found }) => {
        const base = products
          .find((row) => row.id === productId)
          ?.productPackagings.find((row) => row.level === 'BASE');
        if (!base) throw new Error(`Product ${productId} has no base packaging`);
        const quantity = text4(found);
        return { productId, lotId, packagingId: base.id, packagingQuantity: quantity, quantity };
      }),
    });
    const sent = await shipTransfer(deps, tx, v, transferId, null);
    await receiveTransfer(deps, tx, v, transferId, {
      version: null,
      lines: sent.stockTransferLines.map((line) => ({
        lineId: line.id,
        quantity: line.quantity.toFixed(4),
      })),
      missing: 'SEND_BACK',
    });
    return { transferId, difference: text4(difference) };
  },
});

async function importOperation(
  deps: InventoryDeps,
  tx: TenantTx,
  v: ValidationScope,
  { record, stamp, series, originalLineIds }: ImportedOperation,
): Promise<{ anomalies: StockAnomaly[] }> {
  const type = IMPORTED_TYPES.find((known) => known === record.type);
  if (!type || record.tenantId !== v.tenantId || record.dossierId !== v.dossierId) {
    throw invalidField('record', 'not_a_device_operation');
  }
  if (record.movements.some((m) => m.cost !== null || m.costOfId !== null)) {
    throw invalidField('record.movements', 'has_costs');
  }
  const link = {
    ...(record.salesDocumentId && { salesDocumentId: record.salesDocumentId }),
    ...(record.transferId && { transferId: record.transferId }),
    ...(record.inventoryCountId && { inventoryCountId: record.inventoryCountId }),
  };
  const at = { tenantId: v.tenantId, dossierId: v.dossierId };
  await tx.stockOperation.create({
    data: {
      ...at,
      ...link,
      id: record.id,
      type,
      operationDate: dateColumn(record.operationDate),
      reason: record.reason,
      createdById: record.userId,
      createdAt: v.now,
    },
  });
  const rows = record.movements.map((m) => ({
    ...at,
    id: crypto.randomUUID(),
    operationId: record.id,
    lineNo: m.lineNo,
    warehouseId: m.warehouseId,
    productId: m.productId,
    lotId: m.lotId,
    packagingId: m.packagingId,
    packagingQuantity: m.packagingQuantity,
    quantity: m.quantity,
    occurredAt: stamp.occurredAt,
    salesLineId: m.salesLineId,
    createdAt: v.now,
  }));
  await tx.stockMovement.createMany({ data: rows });
  await tx.stockOperation.updateMany({
    where: { id: record.id },
    data: {
      status: 'VALIDATED',
      validatedById: record.userId,
      validatedAt: stamp.occurredAt,
      ...(series && { ...series, number: record.number }),
      chainId: stamp.chainId,
      sequenceNo: stamp.sequenceNo,
      prevHash: stamp.prevHash,
      recordHash: stamp.recordHash,
    },
  });
  // A count without any difference moves nothing.
  if (rows.length === 0) return { anomalies: [] };

  await repo.changeLevels(
    tx,
    v,
    rows.map((row) => ({ ...row, onHand: D(row.quantity), reserved: ZERO })),
    v.now,
  );
  const originals = rows.flatMap((row) => originalLineIds?.get(row.salesLineId ?? '') ?? []);
  const costs = await repo.issueCosts(tx, originals);
  await post(
    deps,
    tx,
    v,
    {
      type: 'COST_ASSIGNMENT',
      date: v.fiscalDate,
      ...(Object.keys(link).length > 0 ? { link } : {}),
      values: type,
    },
    rows.map((row) => {
      const unitCost = costs.get(originalLineIds?.get(row.salesLineId ?? '') ?? '');
      return {
        warehouseId: row.warehouseId,
        productId: row.productId,
        lotId: row.lotId,
        quantity: D(row.quantity),
        costOfId: row.id,
        costing: unitCost ? { kind: 'AT', unitCost } : { kind: 'CURRENT' },
      };
    }),
  );
  const touched = new Set(rows.map((row) => repo.placeKey(row)));
  const levels = await repo.readLevels(tx, v, {
    productIds: rows.map((row) => row.productId),
    warehouseIds: rows.map((row) => row.warehouseId),
  });
  return {
    anomalies: levels
      .filter((row) => row.onHand.lt(0) && touched.has(repo.placeKey(row)))
      .map(({ warehouseId, productId, lotId, onHand }) => ({
        code: 'van_stock_negative',
        ...{ warehouseId, productId, lotId },
        quantity: text4(onHand),
      })),
  };
}
/** What a phone may write by itself. Everything else happens at the office. */
const IMPORTED_TYPES = ['SALE_ISSUE', 'SALE_RETURN', 'INVENTORY_COUNT', 'LOSS'] as const;
