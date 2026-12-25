import type { CanonicalValue } from '../canonical.js';
import { toAmount, type Amount } from '../decimal.js';

export interface StockMovementRecord {
  readonly lineNo: number;
  readonly warehouseId: string;
  /** The id, because a reference (SKU) may be corrected later. */
  readonly productId: string;
  readonly lotId: string | null;
  /** In base units. Positive in, negative out. */
  readonly quantity: Amount;
  readonly packagingId: string | null;
  readonly packagingQuantity: Amount | null;
  /** All null on a device, which never knows costs. Company-wide figures after the row. */
  readonly cost: {
    readonly unitCost: Amount;
    readonly value: Amount;
    readonly quantityAfter: Amount;
    readonly valueAfter: Amount;
    readonly pmpAfter: Amount;
  } | null;
  /** The device movement that a COST_ASSIGNMENT row values, and the assignment it corrects. */
  readonly costOfId: string | null;
  readonly replacesCostId: string | null;
  readonly salesLineId: string | null;
  readonly purchaseLineId: string | null;
}

export interface StockOperationRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly dossierId: string;
  readonly type: string;
  /** Null when a document that has its own number caused the operation. */
  readonly number: string | null;
  readonly operationDate: string;
  readonly salesDocumentId: string | null;
  readonly purchaseDocumentId: string | null;
  readonly transferId: string | null;
  readonly inventoryCountId: string | null;
  readonly reversesId: string | null;
  readonly reason: string | null;
  readonly movements: readonly StockMovementRecord[];
  readonly userId: string | null;
}

/** `stock_operation.v1` of fiscal-dz.md, section 3. A changed layout needs a `v2`. */
export function stockOperationPayload(o: StockOperationRecord): {
  readonly schema: string;
  readonly [key: string]: CanonicalValue;
} {
  return {
    schema: 'stock_operation.v1',
    id: o.id,
    tenant_id: o.tenantId,
    dossier_id: o.dossierId,
    type: o.type,
    number: o.number,
    operation_date: o.operationDate,
    sales_document_id: o.salesDocumentId,
    purchase_document_id: o.purchaseDocumentId,
    transfer_id: o.transferId,
    inventory_count_id: o.inventoryCountId,
    reverses_id: o.reversesId,
    reason: o.reason,
    movements: [...o.movements]
      .sort((a, b) => a.lineNo - b.lineNo)
      .map((m) => ({
        line_no: String(m.lineNo),
        warehouse_id: m.warehouseId,
        product_id: m.productId,
        lot_id: m.lotId,
        quantity: toAmount(m.quantity),
        packaging_id: m.packagingId,
        packaging_quantity: m.packagingQuantity === null ? null : toAmount(m.packagingQuantity),
        unit_cost: m.cost && toAmount(m.cost.unitCost),
        value: m.cost && toAmount(m.cost.value),
        quantity_after: m.cost && toAmount(m.cost.quantityAfter),
        value_after: m.cost && toAmount(m.cost.valueAfter),
        pmp_after: m.cost && toAmount(m.cost.pmpAfter),
        cost_of_id: m.costOfId,
        replaces_cost_id: m.replacesCostId,
        sales_line_id: m.salesLineId,
        purchase_line_id: m.purchaseLineId,
      })),
    user_id: o.userId,
  };
}
