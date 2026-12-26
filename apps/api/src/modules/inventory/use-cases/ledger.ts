import { isOpen } from '@zaki/contracts';
import { stockOperationPayload } from '@zaki/fiscal-engine';
import type { $Enums, TenantTx } from '../../../platform/database/index.js';
import { AppError, type ValidationScope } from '../../../platform/kernel/index.js';
import { publishDomainEvent } from '../../../platform/outbox/index.js';
import { dateColumn, text4, ZERO, type Exact } from '../../catalog-colisage/index.js';
import { OPERATION_LABELS } from '../domain/labels.js';
import { costOf, NO_STOCK, type Costing, type CostStep, type CostState } from '../domain/pmp.js';
import type { InventoryDeps } from '../ports.js';
import * as repo from '../repository.js';

export interface Move extends repo.Place {
  /** In base units. Positive in, negative out, zero for a change of value only. */
  readonly quantity: Exact;
  readonly packagingId?: string | null;
  readonly packagingQuantity?: string | null;
  readonly costing: Costing;
  readonly salesLineId?: string;
  readonly purchaseLineId?: string;
  /** The order line whose reservation these goods use up. */
  readonly reservedLineId?: string | null;
  /**
   * Values a movement that a device wrote without costs. The goods already moved, so only the
   * company's quantity, value and PMP change here.
   */
  readonly costOfId?: string;
}
export interface Operation {
  readonly type: $Enums.StockOperationType;
  readonly date: string;
  readonly reason?: string | null;
  /** The document that caused it. Without one, the operation takes its own number. */
  readonly link?: {
    readonly salesDocumentId?: string;
    readonly purchaseDocumentId?: string;
    readonly transferId?: string;
    readonly inventoryCountId?: string;
  };
  readonly reverses?: { readonly id: string; readonly type: $Enums.StockOperationType };
  /**
   * `FREE` by default: goods promised to an order cannot leave. `ON_HAND` records a fact, such as
   * a breakage, which is true even when the goods were promised.
   */
  readonly limit?: 'FREE' | 'ON_HAND';
  /** COST_ASSIGNMENT only: the type of the device operation it values. */
  readonly values?: $Enums.StockOperationType;
}
export interface Posted {
  readonly operationId: string;
  /** In the order of the moves. */
  readonly steps: readonly CostStep[];
  /** Cost of goods already gone that a revaluation found. */
  readonly expensed: Exact;
}

/**
 * The only way stock changes. Values the moves, updates levels and costs, and writes the
 * operation, its chain entry and its event. All of it commits or none of it does.
 */
export async function post(
  deps: InventoryDeps,
  tx: TenantTx,
  v: ValidationScope,
  operation: Operation,
  moves: readonly Move[],
): Promise<Posted> {
  if (moves.length === 0) throw new Error('A stock operation needs at least one movement');
  const states = await repo.lockCosts(
    tx,
    v,
    moves.map((move) => move.productId),
  );
  const steps: CostStep[] = [];
  let expensed = ZERO;
  for (const move of moves) {
    const before: CostState = states.get(move.productId) ?? NO_STOCK;
    const result = costOf(before, move.quantity, move.costing, steps.at(-1) ?? null);
    states.set(move.productId, result.step.after);
    steps.push(result.step);
    expensed = expensed.plus(result.expensed);
  }

  const physical = moves.filter((move) => move.costOfId === undefined);
  const consumed = await consumeReservations(tx, v, physical);
  await repo.changeLevels(
    tx,
    v,
    [...physical.map((m) => ({ ...m, onHand: m.quantity, reserved: ZERO })), ...consumed],
    v.now,
  );
  const outgoing = physical.filter((move) => move.quantity.lt(0));
  await refuseShortage(tx, v, outgoing, operation.limit);

  const receipt = operation.type === 'PURCHASE_RECEIPT';
  await repo.saveCosts(
    tx,
    v,
    [...states].map(([productId, state]) => {
      const last = receipt ? moves.findLast((move) => move.productId === productId) : undefined;
      const lastPurchaseCost = last?.costing.kind === 'AT' ? last.costing.unitCost : null;
      return { ...state, productId, lastPurchaseCost };
    }),
    v.now,
  );

  const operationId = await write(deps, tx, v, operation, moves, steps, expensed);
  return { operationId, steps, expensed };
}

/** Unless the tenant allows it, nobody sells what is not there or is promised to someone else. */
export async function refuseShortage(
  tx: TenantTx,
  v: ValidationScope,
  places: readonly Pick<repo.Place, 'warehouseId' | 'productId'>[],
  limit: 'FREE' | 'ON_HAND' = 'FREE',
): Promise<void> {
  if (isOpen({ flag: 'allow_negative_stock' }, v.entitlements)) return;
  const shortages = await repo.findShortages(tx, v, places, limit);
  const [first] = shortages;
  if (!first) return;
  throw new AppError('inventory.insufficient_stock', {
    params: {
      sku: first.sku,
      warehouse: first.warehouseCode,
      missing: text4(first.free.neg()),
      products: shortages.length,
    },
    // Every product that is short, so that the screen marks all the lines at once.
    fields: shortages.map((s) => ({ path: `products.${s.productId}`, code: 'insufficient_stock' })),
  });
}

async function consumeReservations(
  tx: TenantTx,
  v: ValidationScope,
  moves: readonly Move[],
): Promise<repo.LevelChange[]> {
  const wanted = new Map<string, Exact>();
  for (const { reservedLineId, quantity } of moves) {
    if (!reservedLineId || !quantity.lt(0)) continue;
    wanted.set(reservedLineId, (wanted.get(reservedLineId) ?? ZERO).minus(quantity));
  }
  if (wanted.size === 0) return [];
  const changes: repo.LevelChange[] = [];
  for (const row of await repo.activeReservations(tx, [...wanted.keys()])) {
    const open = row.quantity.minus(row.consumedQuantity);
    const need = wanted.get(row.salesLineId) ?? ZERO;
    if (!need.gt(0)) continue;
    const taken = need.lt(text4(open)) ? need : ZERO.plus(text4(open));
    wanted.set(row.salesLineId, need.minus(taken));
    await tx.stockReservation.updateMany({
      where: { id: row.id },
      data: {
        consumedQuantity: { increment: text4(taken) },
        ...(taken.eq(text4(open)) ? { status: 'CONSUMED' as const } : {}),
        updatedAt: v.now,
      },
    });
    // Released where it was reserved, even if the goods left from another warehouse.
    const { warehouseId, productId, lotId } = row;
    changes.push({ warehouseId, productId, lotId, onHand: ZERO, reserved: taken.neg() });
  }
  return changes;
}

async function write(
  deps: InventoryDeps,
  tx: TenantTx,
  v: ValidationScope,
  operation: Operation,
  moves: readonly Move[],
  steps: readonly CostStep[],
  expensed: Exact,
): Promise<string> {
  const { type, date, link, reverses } = operation;
  const legal =
    link === undefined
      ? await deps.fiscal.allocateNumber(tx, v, {
          documentType: 'STOCK_OPERATION',
          issueDate: date,
        })
      : null;
  const { id } = await tx.stockOperation.create({
    data: {
      tenantId: v.tenantId,
      dossierId: v.dossierId,
      type,
      operationDate: dateColumn(date),
      reason: operation.reason ?? null,
      reversesId: reverses?.id ?? null,
      ...link,
      createdById: v.userId,
      createdAt: v.now,
    },
    select: { id: true },
  });
  await tx.stockMovement.createMany({
    data: moves.map((move, index) => {
      const step = steps[index];
      if (!step) throw new Error('Every movement has a cost');
      return {
        tenantId: v.tenantId,
        dossierId: v.dossierId,
        operationId: id,
        lineNo: index + 1,
        warehouseId: move.warehouseId,
        productId: move.productId,
        lotId: move.lotId,
        packagingId: move.packagingId ?? null,
        packagingQuantity: move.packagingQuantity ?? null,
        quantity: text4(move.costOfId === undefined ? move.quantity : ZERO),
        costOfId: move.costOfId ?? null,
        unitCost: text4(step.unitCost),
        value: text4(step.value),
        quantityAfter: text4(step.after.quantity),
        valueAfter: text4(step.after.value),
        pmpAfter: text4(step.after.pmp),
        occurredAt: v.now,
        salesLineId: move.salesLineId ?? null,
        purchaseLineId: move.purchaseLineId ?? null,
        createdAt: v.now,
      };
    }),
  });
  const [row] = await repo.findOperations(tx, [id]);
  if (!row) throw new Error('The operation was just written');
  const number = legal?.number ?? null;
  const stamp = await deps.audit.append(tx, v, {
    type: 'STOCK_OPERATION',
    id,
    documentNumber: number,
    // A draft cannot hold a number yet, so what the update below adds is added here too.
    payload: stockOperationPayload(repo.recordOf({ ...row, number, validatedById: v.userId })),
  });
  await tx.stockOperation.updateMany({
    where: { id },
    data: {
      status: 'VALIDATED',
      validatedById: v.userId,
      validatedAt: stamp.occurredAt,
      ...(legal && {
        number: legal.number,
        seriesId: legal.seriesId,
        numberValue: legal.numberValue,
      }),
      chainId: stamp.chainId,
      sequenceNo: stamp.sequenceNo,
      prevHash: stamp.prevHash,
      recordHash: stamp.recordHash,
    },
  });
  await publishDomainEvent(tx, {
    tenantId: v.tenantId,
    dossierId: v.dossierId,
    type: 'inventory.operation.validated.v1',
    aggregateType: 'stock_operation',
    aggregateId: id,
    payload: {
      date,
      number,
      label: operation.reason ?? OPERATION_LABELS[type],
      operationType: type,
      reversedType: reverses?.type ?? null,
      valuedType: operation.values ?? null,
      value: text4(steps.reduce((sum, step) => sum.plus(step.value), ZERO)),
      soldValue: text4(expensed),
    },
  });
  return id;
}
