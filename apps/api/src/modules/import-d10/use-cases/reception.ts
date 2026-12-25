import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type TenantContext,
  type ValidationScope,
} from '../../../platform/kernel/index.js';
import {
  D,
  dateColumn,
  dateOrNull,
  dateText,
  round4,
  text4,
  ZERO,
  type Exact,
} from '../../catalog-colisage/index.js';
import { total, type LandedCost } from '../domain/landed-cost.js';
import type { ImportDeps } from '../ports.js';
import type * as repo from '../repository.js';
import { BEFORE_RECEPTION, change } from './files.js';
import { costOf, gapsOf, goodsOf } from './view.js';

/** The cost of the file, or the lines to complete before it exists. */
function knownCost(file: repo.FileRow): LandedCost {
  const cost = costOf(file);
  if (cost.missing.length === 0) return cost;
  const lacking = new Set(cost.missing.map((item) => item.lineId));
  const lines = goodsOf(file)
    .filter(({ line }) => lacking.has(line.id))
    .map(({ invoice, line }) => `${invoice.number}/${line.lineNo}`);
  throw new AppError('imports.measure_missing', { params: { lines: lines.join(', ') } });
}

/** Writes who carries what, and one line of history. */
async function writeCosting(
  tx: TenantTx,
  v: ValidationScope,
  file: repo.FileRow,
  cost: LandedCost,
  parts: { readonly stock: Exact; readonly sold: Exact },
): Promise<void> {
  const own = { tenantId: v.tenantId, dossierId: v.dossierId, createdAt: v.now };
  const lineIds = goodsOf(file).map(({ line }) => line.id);
  await tx.landedCostAllocation.deleteMany({ where: { invoiceLineId: { in: lineIds } } });
  await tx.landedCostAllocation.createMany({
    data: cost.shares.map((part) => ({
      ...own,
      chargeId: part.chargeId,
      invoiceLineId: part.lineId,
      amount: text4(part.amount),
    })),
  });
  await tx.importCosting.create({
    data: {
      ...own,
      importFileId: file.id,
      costedOn: dateColumn(v.fiscalDate),
      userId: v.userId,
      totalCost: text4(cost.landed),
      stockPart: text4(parts.stock),
      soldPart: text4(parts.sold),
    },
  });
}

/** Everything arrives at once. What is missing or broken is then written off as a stock loss. */
export async function receive(
  deps: ImportDeps,
  id: string,
  { version }: { version: number },
  ctx: TenantContext,
  tx: TenantTx,
) {
  const v = await deps.audit.begin(tx, inDossier(ctx));
  return change(deps, tx, v, { id, version, while: BEFORE_RECEPTION }, async (file) => {
    const goods = goodsOf(file);
    if (goods.length === 0) throw new AppError('imports.nothing_to_receive');
    const cost = knownCost(file);
    const warehouseId = file.warehouseId ?? (await deps.inventory.defaultWarehouse(tx, v));
    const bookedCosts: Exact[] = [];
    for (const invoice of file.importInvoices) {
      const own = goods.flatMap(({ line, value, invoice: from }) => {
        const lineCost = cost.lines.get(line.id);
        return from.id === invoice.id && lineCost ? [{ line, value, ...lineCost }] : [];
      });
      const purchase = await deps.purchases.receiveImport(tx, v, {
        importFileId: id,
        supplierId: file.partnerId,
        supplierNumber: invoice.number,
        supplierDate: dateText(invoice.invoiceDate),
        dueDate: dateOrNull(invoice.dueDate),
        warehouseId,
        lines: own.map(({ line, value, unitCost }) => ({
          productId: line.productId,
          packagingId: line.packagingId,
          description: line.product.nameFr,
          packagingQuantity: line.packagingQuantity.toFixed(4),
          quantity: line.quantity.toFixed(4),
          amount: text4(value),
          landedUnitCost: text4(unitCost),
          lot: line.lotNumber
            ? {
                number: line.lotNumber,
                manufacturedOn: dateOrNull(line.productionDate),
                expiresOn: dateOrNull(line.expiryDate),
              }
            : null,
        })),
      });
      await tx.importInvoice.updateMany({
        where: { id: invoice.id },
        data: { purchaseDocumentId: purchase.id },
      });
      for (const { line, unitCost } of own) {
        const bookedCost = round4(unitCost.mul(D(line.quantity)));
        bookedCosts.push(bookedCost);
        await tx.importInvoiceLine.updateMany({
          where: { id: line.id },
          data: { bookedCost: text4(bookedCost) },
        });
      }
    }
    await writeCosting(tx, v, file, cost, { stock: total(bookedCosts), sold: ZERO });
    await recordAudit(tx, ctx, {
      action: 'imports.file.received',
      entityType: 'import_file',
      entityId: id,
      after: { number: file.number, landedCost: text4(cost.landed) },
    });
    return {
      status: 'RECEIVED',
      warehouseId,
      receivedOn: dateColumn(v.fiscalDate),
      arrivedOn: file.arrivedOn ?? dateColumn(v.fiscalDate),
      costedAt: v.now,
    };
  });
}

/**
 * Charges known after the reception. Goods still here change the average cost, goods already sold
 * change the margin of the month.
 */
export async function carryCost(
  deps: ImportDeps,
  id: string,
  { version }: { version: number },
  ctx: TenantContext,
  tx: TenantTx,
) {
  const v = await deps.audit.begin(tx, inDossier(ctx));
  return change(deps, tx, v, { id, version, while: ['RECEIVED', 'COSTED'] }, async (file) => {
    const cost = knownCost(file);
    const gaps = gapsOf(file, cost);
    const [first] = file.importInvoices;
    if (gaps.length === 0 || !first?.purchaseDocumentId) {
      throw new AppError('imports.nothing_to_carry');
    }
    // One figure per product: stock has one average cost, whatever invoice the goods came with.
    const products = new Map<string, { quantity: Exact; amount: Exact }>();
    for (const { line, amount } of gaps) {
      const known = products.get(line.productId) ?? { quantity: ZERO, amount: ZERO };
      products.set(line.productId, {
        quantity: known.quantity.plus(D(line.quantity)),
        amount: known.amount.plus(amount),
      });
    }
    const lines = [...products]
      .filter(([, part]) => !part.amount.isZero())
      .map(([productId, part]) => ({
        productId,
        quantity: text4(part.quantity),
        amount: text4(part.amount),
      }));
    const { onSoldGoods } =
      lines.length === 0
        ? { onSoldGoods: '0' }
        : await deps.purchases.carryImportCost(tx, v, {
            purchaseDocumentId: first.purchaseDocumentId,
            reason: file.number,
            lines,
          });
    for (const { line, booked, amount } of gaps) {
      await tx.importInvoiceLine.updateMany({
        where: { id: line.id },
        data: { bookedCost: text4(booked.plus(amount)) },
      });
    }
    const sold = D(onSoldGoods);
    const stock = total(gaps.map((item) => item.amount)).minus(sold);
    await writeCosting(tx, v, file, cost, { stock, sold });
    await recordAudit(tx, ctx, {
      action: 'imports.cost.carried',
      entityType: 'import_file',
      entityId: id,
      after: { number: file.number, stock: text4(stock), sold: text4(sold) },
    });
    return { status: 'COSTED', costedAt: v.now };
  });
}
