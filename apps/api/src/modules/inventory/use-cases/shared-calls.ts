import type { TenantTx } from '../../../platform/database/index.js';
import { AppError, type ValidationScope } from '../../../platform/kernel/index.js';
import { D, invalidField, text4, ZERO, type Exact } from '../../catalog-colisage/index.js';
import type { Inventory, LotQuantity, StockResult } from '../contract.js';
import type { InventoryDeps } from '../ports.js';
import * as repo from '../repository.js';
import { accessOf, requireAccess, type Access } from './access.js';
import { post, refuseShortage, type Move, type Operation } from './ledger.js';

/** One line of a document, before it is split over lots. */
interface Line {
  readonly lineId: string;
  readonly warehouseId: string;
  readonly productId: string;
  readonly quantity: string;
  readonly packagingId: string | null;
  readonly packagingQuantity: string | null;
  readonly lots?: readonly LotQuantity[] | undefined;
}

/** The calls of contract.ts. */
export function sharedCalls(deps: InventoryDeps): Inventory {
  /** Writes one operation for a document and answers per line. */
  async function move(
    tx: TenantTx,
    v: ValidationScope,
    operation: Operation,
    direction: 1 | -1,
    lines: readonly Line[],
    detail: (line: Line, index: number) => Pick<Move, 'costing'> & Partial<Move>,
  ): Promise<StockResult> {
    const right: keyof Access = direction === 1 ? 'canReceive' : 'canIssue';
    await requireAccess(
      tx,
      v,
      lines.map(({ warehouseId }) => ({ warehouseId, right })),
    );
    const moves: { line: number; move: Move }[] = [];
    for (const [index, line] of lines.entries()) {
      const total = D(line.quantity);
      if (!total.gt(0)) throw invalidField(`lines.${index}.quantity`, 'not_positive');
      const chosen =
        line.lots ??
        (direction === -1 ? await deps.lots?.allocate(tx, v, { ...line, quantity: total }) : null);
      const parts = splitOverLots(total, chosen ?? [], index);
      for (const part of parts) {
        moves.push({
          line: index,
          move: {
            warehouseId: line.warehouseId,
            productId: line.productId,
            lotId: part.lotId,
            quantity: part.quantity.mul(direction),
            packagingId: line.packagingId,
            // The packaging describes the whole line, so a part of it carries none.
            packagingQuantity: parts.length === 1 ? line.packagingQuantity : null,
            ...detail(line, index),
          },
        });
      }
    }
    const posted = await post(
      deps,
      tx,
      v,
      operation,
      moves.map((m) => m.move),
    );
    return {
      operationId: posted.operationId,
      lines: lines.map((line, index) => {
        const own = moves.flatMap((m, at) => {
          const step = posted.steps[at];
          return m.line === index && step ? [{ ...m.move, step }] : [];
        });
        const value = own.reduce((sum, m) => sum.plus(m.step.value), ZERO).abs();
        return {
          lineId: line.lineId,
          unitCost: text4(own[0]?.step.unitCost ?? ZERO),
          value: text4(value),
          lots: own.flatMap((m) =>
            m.lotId === null ? [] : [{ lotId: m.lotId, quantity: text4(m.quantity.abs()) }],
          ),
        };
      }),
    };
  }

  return {
    issueSale: (tx, v, { salesDocumentId, date, lines }) =>
      move(
        tx,
        v,
        { type: 'SALE_ISSUE', date, link: { salesDocumentId } },
        -1,
        lines.map((line) => ({ ...line, lineId: line.salesLineId })),
        (line, index) => ({
          costing: { kind: 'CURRENT' },
          salesLineId: line.lineId,
          reservedLineId: lines[index]?.reservedLineId ?? null,
        }),
      ),

    async returnSale(tx, v, { salesDocumentId, date, lines }) {
      const costs = await repo.issueCosts(
        tx,
        lines.map((line) => line.originalLineId),
      );
      return move(
        tx,
        v,
        { type: 'SALE_RETURN', date, link: { salesDocumentId } },
        1,
        lines.map((line) => ({ ...line, lineId: line.salesLineId })),
        (line, index) => {
          const unitCost = costs.get(lines[index]?.originalLineId ?? '');
          return {
            costing: unitCost ? { kind: 'AT', unitCost } : { kind: 'CURRENT' },
            salesLineId: line.lineId,
          };
        },
      );
    },

    async receivePurchase(tx, v, { purchaseDocumentId, date, lines }) {
      const received: (Line & { unitCost: Exact })[] = [];
      for (const { lots, ...line } of lines) {
        const known: LotQuantity[] = [];
        for (const lot of lots ?? []) {
          const lotId = await repo.findOrCreateLot(tx, v, { ...lot, productId: line.productId });
          known.push({ lotId, quantity: lot.quantity });
        }
        received.push({
          ...line,
          lineId: line.purchaseLineId,
          unitCost: D(line.unitCost),
          lots: known,
        });
      }
      return move(
        tx,
        v,
        { type: 'PURCHASE_RECEIPT', date, link: { purchaseDocumentId } },
        1,
        received,
        (line, index) => ({
          costing: { kind: 'AT', unitCost: received[index]?.unitCost ?? ZERO },
          purchaseLineId: line.lineId,
        }),
      );
    },

    returnPurchase: (tx, v, { purchaseDocumentId, date, lines }) =>
      move(
        tx,
        v,
        { type: 'PURCHASE_RETURN', date, link: { purchaseDocumentId } },
        -1,
        lines.map((line) => ({ ...line, lineId: line.purchaseLineId })),
        (line) => ({ costing: { kind: 'CURRENT' }, purchaseLineId: line.lineId }),
      ),

    async revalue(tx, v, { purchaseDocumentId, date, reason, lines }) {
      const posted = await post(
        deps,
        tx,
        v,
        { type: 'COST_REVALUATION', date, reason, link: { purchaseDocumentId } },
        lines.map((line) => ({
          warehouseId: line.warehouseId,
          productId: line.productId,
          lotId: null,
          quantity: ZERO,
          costing: { kind: 'REVALUE', units: D(line.quantity), difference: D(line.amount) },
        })),
      );
      return { onSoldGoods: text4(posted.expensed) };
    },

    async costs(tx, ctx, productIds) {
      const known = await repo.readCosts(tx, ctx, productIds);
      return new Map(
        productIds.map((id) => {
          const pmp = known.get(id);
          return [id, pmp ? text4(pmp) : null];
        }),
      );
    },

    async available(tx, ctx, { warehouseId, productIds }) {
      const free = new Map(productIds.map((id) => [id, ZERO]));
      for (const row of await repo.readLevels(tx, ctx, {
        productIds,
        warehouseIds: [warehouseId],
      })) {
        const sum = free.get(row.productId) ?? ZERO;
        free.set(row.productId, sum.plus(row.onHand).minus(row.reserved));
      }
      return new Map([...free].map(([id, quantity]) => [id, text4(quantity)]));
    },

    async defaultWarehouse(tx, ctx) {
      const access = await accessOf(tx, ctx.userId);
      const open = await tx.warehouse.findMany({
        where: { dossierId: ctx.dossierId, archivedAt: null, kind: { in: ['DEPOT', 'STORE'] } },
        orderBy: [{ isDefault: 'desc' }, { code: 'asc' }],
        select: { id: true },
      });
      // Someone limited to one shop works there, not in the main depot.
      const first = open.find(({ id }) => access === null || access.has(id));
      if (!first) throw new AppError('resource.not_found');
      return first.id;
    },

    async reserve(tx, v, lines) {
      await requireAccess(
        tx,
        v,
        lines.map(({ warehouseId }) => ({ warehouseId, right: 'canIssue' })),
      );
      const wanted = lines.flatMap((line, index) =>
        splitOverLots(D(line.quantity), line.lots ?? [], index).map((part) => ({
          ...line,
          ...part,
        })),
      );
      await tx.stockReservation.createMany({
        data: wanted.map((line) => ({
          tenantId: v.tenantId,
          dossierId: v.dossierId,
          salesLineId: line.salesLineId,
          warehouseId: line.warehouseId,
          productId: line.productId,
          lotId: line.lotId,
          quantity: text4(line.quantity),
          createdAt: v.now,
        })),
      });
      await repo.changeLevels(
        tx,
        v,
        wanted.map((line) => ({ ...line, onHand: ZERO, reserved: line.quantity })),
        v.now,
      );
      await refuseShortage(tx, v, wanted);
    },

    async release(tx, v, salesLineIds) {
      const rows = await repo.activeReservations(tx, salesLineIds);
      await tx.stockReservation.updateMany({
        where: { id: { in: rows.map((row) => row.id) } },
        data: { status: 'RELEASED', updatedAt: v.now },
      });
      await repo.changeLevels(
        tx,
        v,
        rows.map(({ warehouseId, productId, lotId, quantity, consumedQuantity }) => ({
          warehouseId,
          productId,
          lotId,
          onHand: ZERO,
          reserved: D(consumedQuantity).minus(D(quantity)),
        })),
        v.now,
      );
    },
  };
}

/** The chosen lots, then what they do not cover without a lot. */
function splitOverLots(
  total: Exact,
  lots: readonly LotQuantity[],
  index: number,
): { readonly lotId: string | null; readonly quantity: Exact }[] {
  const parts = lots.map((lot) => ({ lotId: lot.lotId, quantity: D(lot.quantity) }));
  const rest = parts.reduce((left, part) => left.minus(part.quantity), total);
  if (rest.lt(0) || parts.some((part) => !part.quantity.gt(0))) {
    throw invalidField(`lines.${index}.lots`, 'quantity_mismatch');
  }
  return rest.isZero() ? parts : [...parts, { lotId: null, quantity: rest }];
}
