import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import { Prisma, recordAudit, type TenantTx } from '../../../platform/database/index.js';
import { AppError, inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import {
  D,
  dateText,
  findProducts,
  invalidField,
  notFound,
  text4,
  toBaseQuantity,
  type Exact,
  type ProductRow,
} from '../../catalog-colisage/index.js';
import type { InventoryDeps } from '../ports.js';
import * as repo from '../repository.js';
import { accessOf, requireAccess } from './access.js';
import { post, type Move } from './ledger.js';
import { movementRows, presentMovement } from './levels.js';
import { lotOfEntry, lotStrategy } from './lots/strategy.js';
import { splitOverLots } from './shared-calls.js';

type StockOperation = z.input<typeof api.stockOperation>;

/** Checks typed lines against the catalogue and converts them to base units. */
export async function readLines<
  L extends { productId: string; packagingId: string; quantity: string },
>(
  tx: TenantTx,
  lines: readonly L[],
): Promise<{ line: L; product: ProductRow; factor: Exact; base: Exact }[]> {
  const products = new Map(
    (
      await findProducts(
        tx,
        lines.map((line) => line.productId),
      )
    ).map((row) => [row.id, row]),
  );
  return lines.map((line, index) => {
    const product = products.get(line.productId);
    if (!product || product.status === 'ARCHIVED') {
      throw invalidField(`lines.${index}.productId`, 'unknown');
    }
    if (product.kind === 'SERVICE') throw invalidField(`lines.${index}.productId`, 'not_stocked');
    const packaging = product.productPackagings.find((row) => row.id === line.packagingId);
    if (!packaging) throw invalidField(`lines.${index}.packagingId`, 'unknown');
    const factor = D(packaging.baseQuantity);
    const base = toBaseQuantity(D(line.quantity), { baseQuantity: factor }, product.baseUnit);
    if (base === null) throw invalidField(`lines.${index}.quantity`, 'not_whole');
    return { line, product, factor, base };
  });
}

export const getOperation = (deps: InventoryDeps, id: string, ctx: TenantContext) =>
  deps.db.withTenant(ctx, (tx) => load(tx, ctx, id));

async function load(tx: TenantTx, ctx: TenantContext, id: string): Promise<StockOperation> {
  const { tenantId, dossierId } = inDossier(ctx);
  const row = await tx.stockOperation.findFirst({
    where: { id, dossierId },
    include: { validatedBy: true, stockOperationsAsReverses: { select: { id: true } } },
  });
  if (!row) throw notFound();
  const access = await accessOf(tx, ctx.identity.userId);
  const all = await movementRows(
    tx,
    tenantId,
    [
      Prisma.sql`m.operation_id = ${id}::uuid`,
      access
        ? Prisma.sql`m.warehouse_id = ANY(${[...access.keys()]}::uuid[])`
        : Prisma.sql`w.kind <> 'TRANSIT'`,
    ],
    2000,
  );
  if (access && all.length === 0) throw notFound();
  const seesCost = ctx.can('inventory.cost.read');
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    number: row.number,
    operationDate: dateText(row.operationDate),
    reason: row.reason,
    reversesId: row.reversesId,
    reversedById: row.stockOperationsAsReverses[0]?.id ?? null,
    salesDocumentId: row.salesDocumentId,
    purchaseDocumentId: row.purchaseDocumentId,
    transferId: row.transferId,
    inventoryCountId: row.inventoryCountId,
    validatedAt: row.validatedAt?.toISOString() ?? null,
    validatedBy: row.validatedBy?.fullName ?? null,
    movements: all.reverse().map((m) => presentMovement(m, seesCost)),
  };
}

export async function createOperation(
  deps: InventoryDeps,
  input: z.output<typeof api.stockOperations.create.body>,
  ctx: TenantContext,
  tx: TenantTx,
): Promise<StockOperation> {
  const v = await deps.audit.begin(tx, inDossier(ctx));
  const { type, warehouseId, reason } = input;
  const lines = await readLines(tx, input.lines);
  const costs = await repo.readCosts(
    tx,
    v,
    lines.map(({ product }) => product.id),
  );
  const signed = lines.map(({ line, product, factor, base }, index) => {
    const fail = (field: string, code: string) => invalidField(`lines.${index}.${field}`, code);
    if (base.isZero()) throw fail('quantity', 'not_positive');
    if (type !== 'ADJUSTMENT' && base.lt(0)) throw fail('quantity', 'not_positive');
    const quantity = type === 'LOSS' ? base.neg() : base;
    if (quantity.lt(0) && line.unitCost !== undefined) throw fail('unitCost', 'not_used');
    if (quantity.lt(0) && line.newLot !== undefined) throw fail('newLot', 'not_used');
    const costing = (): Move['costing'] => {
      if (quantity.lt(0)) return { kind: 'CURRENT' };
      if (line.unitCost !== undefined) {
        return { kind: 'AT', unitCost: D(line.unitCost).div(factor).toDecimalPlaces(4) };
      }
      // Goods that enter at no cost would halve the average without anyone noticing.
      if (type === 'OPENING' || !costs.has(product.id)) throw fail('unitCost', 'required');
      return { kind: 'CURRENT' };
    };
    return { line, productId: product.id, quantity, costing: costing() };
  });
  // Oldest lots first: what is thrown away is most often what has expired.
  const removed = signed.filter(({ quantity }) => quantity.lt(0));
  const chosen = await lotStrategy(v.entitlements).leaving(
    tx,
    v,
    'REMOVE',
    removed.map(({ line, productId, quantity }) => ({
      productId,
      warehouseId,
      quantity: quantity.neg(),
      lots: line.lotId ? [{ lotId: line.lotId, quantity: text4(quantity.neg()) }] : undefined,
    })),
  );
  const moves: Move[] = [];
  for (const [index, entry] of signed.entries()) {
    const { line, productId, quantity, costing } = entry;
    const parts = quantity.lt(0)
      ? splitOverLots(quantity.neg(), chosen[removed.indexOf(entry)] ?? [], index)
      : [
          {
            lotId: await lotOfEntry(tx, v, { ...line, productId, quantity }, `lines.${index}`),
            quantity,
          },
        ];
    for (const part of parts) {
      moves.push({
        warehouseId,
        productId,
        lotId: part.lotId,
        quantity: quantity.lt(0) ? part.quantity.neg() : part.quantity,
        packagingId: line.packagingId,
        packagingQuantity: parts.length === 1 ? line.quantity : null,
        costing,
      });
    }
  }
  await requireAccess(
    tx,
    v,
    moves.map(({ quantity }) => ({
      warehouseId,
      right: quantity.lt(0) ? 'canIssue' : 'canReceive',
    })),
  );
  const { operationId } = await post(
    deps,
    tx,
    v,
    { type, date: v.fiscalDate, reason, limit: 'ON_HAND' },
    moves,
  );
  return finish(tx, ctx, operationId, 'inventory.operation.created', reason);
}

async function finish(
  tx: TenantTx,
  ctx: TenantContext,
  id: string,
  action: string,
  reason: string,
): Promise<StockOperation> {
  const operation = await load(tx, ctx, id);
  await recordAudit(tx, ctx, {
    action,
    entityType: 'stock_operation',
    entityId: id,
    reason,
    after: { type: operation.type, number: operation.number, lines: operation.movements.length },
  });
  return operation;
}

/** What a person entered by hand. Everything else is undone by the document that caused it. */
const BY_HAND: ReadonlySet<string> = new Set(['OPENING', 'ADJUSTMENT', 'LOSS']);

export async function reverseOperation(
  deps: InventoryDeps,
  id: string,
  reason: string,
  ctx: TenantContext,
  tx: TenantTx,
): Promise<StockOperation> {
  const v = await deps.audit.begin(tx, inDossier(ctx));
  const [row] = await repo.findOperations(tx, [id]);
  if (!row || row.dossierId !== v.dossierId) throw notFound();
  if (row.status !== 'VALIDATED' || !BY_HAND.has(row.type) || row.transferId !== null) {
    throw new AppError('resource.invalid_state');
  }
  if (await tx.stockOperation.findFirst({ where: { reversesId: id }, select: { id: true } })) {
    throw new AppError('inventory.already_reversed');
  }
  await requireAccess(
    tx,
    v,
    row.stockMovements.map((m) => ({
      warehouseId: m.warehouseId,
      right: m.quantity.gt(0) ? 'canIssue' : 'canReceive',
    })),
  );
  // Last row first, so that each step goes back to the figures before it.
  const moves = [...row.stockMovements].reverse().map((m): Move => {
    const quantity = D(m.quantity).neg();
    const unitCost = D(m.unitCost ?? '0');
    return {
      warehouseId: m.warehouseId,
      productId: m.productId,
      lotId: m.lotId,
      quantity,
      packagingId: m.packagingId,
      packagingQuantity: m.packagingQuantity?.toFixed(4) ?? null,
      costing: { kind: quantity.lt(0) ? 'TAKE_BACK' : 'AT', unitCost },
    };
  });
  const { operationId } = await post(
    deps,
    tx,
    v,
    {
      type: 'REVERSAL',
      date: v.fiscalDate,
      reason,
      reverses: { id, type: row.type },
      limit: 'ON_HAND',
    },
    moves,
  );
  return finish(tx, ctx, operationId, 'inventory.operation.reversed', reason);
}
