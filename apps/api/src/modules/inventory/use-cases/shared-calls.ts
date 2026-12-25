import type { TenantTx } from '../../../platform/database/index.js';
import { AppError, type ValidationScope } from '../../../platform/kernel/index.js';
import { D, invalidField, text4, ZERO, type Exact } from '../../catalog-colisage/index.js';
import type { Inventory, LotQuantity, StockResult } from '../contract.js';
import type { InventoryDeps } from '../ports.js';
import * as repo from '../repository.js';
import { accessOf, requireAccess, type Access } from './access.js';
import { post, refuseShortage, type Move, type Operation } from './ledger.js';
import { lotStrategy, type LeavingLine } from './lots/strategy.js';

/** One line of a document, before it is split over lots. */
interface Line {
  readonly lineId: string;
  readonly warehouseId: string;
  readonly productId: string;
  readonly quantity: string;
  readonly packagingId: string | null;
  readonly packagingQuantity: string | null;
}
/** Lots per line, in the order of the lines. */
type Lots = readonly (readonly LotQuantity[])[];
/** Quantities as numbers, once checked. */
const measured = <L extends { readonly quantity: string }>(lines: readonly L[]) =>
  lines.map((line, index) => {
    const quantity = D(line.quantity);
    if (!quantity.gt(0)) throw invalidField(`lines.${index}.quantity`, 'not_positive');
    return { ...line, quantity };
  });

/** The calls of contract.ts. */
export function sharedCalls(deps: InventoryDeps): Inventory {
  /** Writes one operation for a document and answers per line. */
  async function move(
    tx: TenantTx,
    v: ValidationScope,
    operation: Operation,
    direction: 1 | -1,
    lines: readonly Line[],
    chooseLots: () => Promise<Lots>,
    detail: (line: Line, index: number) => Pick<Move, 'costing'> & Partial<Move>,
  ): Promise<StockResult> {
    const right: keyof Access = direction === 1 ? 'canReceive' : 'canIssue';
    await requireAccess(
      tx,
      v,
      lines.map(({ warehouseId }) => ({ warehouseId, right })),
    );
    const lots = await chooseLots();
    const moves: { line: number; move: Move }[] = [];
    for (const [index, line] of lines.entries()) {
      const parts = splitOverLots(D(line.quantity), lots[index] ?? [], index);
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
        () => lotStrategy(v.entitlements).leaving(tx, v, 'SALE', measured(lines)),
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
        () => lotStrategy(v.entitlements).returning(tx, v, measured(lines)),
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
      const supplier = await tx.purchaseDocument.findFirst({
        where: { id: purchaseDocumentId },
        select: { partnerId: true },
      });
      return move(
        tx,
        v,
        { type: 'PURCHASE_RECEIPT', date, link: { purchaseDocumentId } },
        1,
        lines.map((line) => ({ ...line, lineId: line.purchaseLineId })),
        () =>
          lotStrategy(v.entitlements).arriving(tx, v, measured(lines), supplier?.partnerId ?? null),
        (line, index) => ({
          costing: { kind: 'AT', unitCost: D(lines[index]?.unitCost ?? '0') },
          purchaseLineId: line.lineId,
        }),
      );
    },

    async returnPurchase(tx, v, { purchaseDocumentId, date, lines }) {
      const lots = lotStrategy(v.entitlements);
      const named: LeavingLine[] = [];
      for (const { lotNumber, ...line } of measured(lines)) {
        const lot = lotNumber
          ? await tx.productLot.findFirst({
              where: { dossierId: v.dossierId, productId: line.productId, lotNumber },
              select: { id: true },
            })
          : null;
        named.push({
          ...line,
          lots: lot ? [{ lotId: lot.id, quantity: text4(line.quantity) }] : line.lots,
        });
      }
      return move(
        tx,
        v,
        { type: 'PURCHASE_RETURN', date, link: { purchaseDocumentId } },
        -1,
        lines.map((line) => ({ ...line, lineId: line.purchaseLineId })),
        () => lots.leaving(tx, v, 'REMOVE', named),
        (line) => ({ costing: { kind: 'CURRENT' }, purchaseLineId: line.lineId }),
      );
    },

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

    async saleCosts(tx, _ctx, salesLineIds) {
      const known = await repo.issueCosts(tx, salesLineIds);
      return new Map([...known].map(([id, cost]) => [id, text4(cost)]));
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
      const stuck = await lotStrategy(ctx.entitlements).unsellable(tx, ctx, {
        warehouseId,
        productIds,
      });
      return new Map(
        [...free].map(([id, quantity]) => [id, text4(quantity.minus(stuck.get(id) ?? ZERO))]),
      );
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
export function splitOverLots(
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
