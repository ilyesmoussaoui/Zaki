import type { SalesDocumentRecord, StockOperationRecord } from './payload-types.js';
import { toAmount, type CanonicalValue } from '@zaki/fiscal-engine';

/** `sales_document.v1` and `stock_operation.v1` of fiscal-dz.md, section 3. */

export function salesDocumentPayload(d: SalesDocumentRecord): CanonicalValue {
  const party = (p: SalesDocumentRecord['seller']) => ({
    legal_name: p.legalName,
    legal_name_ar: p.legalNameAr,
    legal_form: p.legalForm,
    activity: p.activity,
    address: p.address,
    address_ar: p.addressAr,
    rc: p.rc,
    nif: p.nif,
    nis: p.nis,
    ai: p.ai,
    share_capital: p.shareCapital === null ? null : toAmount(p.shareCapital),
    phone: p.phone,
  });
  return {
    schema: 'sales_document.v1',
    id: d.id,
    tenant_id: d.tenantId,
    dossier_id: d.dossierId,
    type: d.type,
    number: d.number,
    series_id: d.seriesId,
    issue_date: d.issueDate,
    delivery_date: d.deliveryDate,
    due_date: d.dueDate,
    seller: party(d.seller),
    buyer: { id: d.buyerId, ...party(d.buyer) },
    bl_authorization: d.blAuthorization && {
      number: d.blAuthorization.number,
      date: d.blAuthorization.date,
    },
    transport: {
      driver_name: d.transport.driverName,
      driver_id_number: d.transport.driverIdNumber,
      vehicle_plate: d.transport.vehiclePlate,
    },
    lines: d.lines.map((l) => ({
      id: l.id,
      line_no: String(l.lineNo),
      product_id: l.productId,
      sku: l.sku,
      label: l.label,
      label_ar: l.labelAr,
      packaging_id: l.packagingId,
      packaging_label: l.packagingLabel,
      packaging_quantity: toAmount(l.packagingQuantity),
      quantity: toAmount(l.quantity),
      unit_price_ht: toAmount(l.unitPriceHt),
      discount_rate: toAmount(l.discountRate),
      is_free: l.isFree,
      price_list_item_id: l.priceListItemId,
      promotion_id: l.promotionId,
      tva_code: l.tvaCode,
      tva_rate: toAmount(l.tvaRate),
      ht: toAmount(l.ht),
    })),
    taxes: d.taxes.map((t) => ({
      tva_code: t.tvaCode,
      rate: toAmount(t.rate),
      base: toAmount(t.base),
      tva: toAmount(t.tva),
    })),
    total_ht: toAmount(d.totalHt),
    total_tva: toAmount(d.totalTva),
    total_ttc: toAmount(d.totalTtc),
    payment_term_days: String(d.paymentTermDays),
    ruleset: {
      code: d.ruleset.code,
      version: String(d.ruleset.version),
      content_sha256: d.ruleset.contentSha256,
    },
    user_id: d.userId,
  };
}

export function stockOperationPayload(o: StockOperationRecord): CanonicalValue {
  return {
    schema: 'stock_operation.v1',
    id: o.id,
    tenant_id: o.tenantId,
    dossier_id: o.dossierId,
    type: o.type,
    number: o.number,
    operation_date: o.operationDate,
    warehouse_id: o.warehouseId,
    sales_document_id: o.salesDocumentId,
    reason: o.reason,
    movements: o.movements.map((m) => ({
      id: m.id,
      line_no: String(m.lineNo),
      product_id: m.productId,
      lot_id: m.lotId,
      packaging_id: m.packagingId,
      packaging_quantity: m.packagingQuantity === null ? null : toAmount(m.packagingQuantity),
      quantity: toAmount(m.quantity),
      unit_cost: null,
      pmp_after: null,
    })),
    user_id: o.userId,
  };
}
