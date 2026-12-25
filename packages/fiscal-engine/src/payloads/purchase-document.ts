import { toAmount, toFactor, type Amount } from '../decimal.js';
import { rulesetStamp, type RulesetStamp } from './ruleset-stamp.js';

export interface PurchaseLineRecord {
  readonly id: string;
  readonly lineNo: number;
  /** Null for a charge, such as transport. */
  readonly productId: string | null;
  readonly packagingId: string | null;
  readonly warehouseId: string | null;
  readonly description: string;
  readonly packagingQuantity: Amount;
  /** In base units. */
  readonly quantity: Amount;
  readonly unitPriceHt: Amount;
  readonly discountRate: Amount;
  readonly discountAmount: Amount;
  readonly lineHt: Amount;
  readonly tvaCode: string;
  readonly tvaRate: Amount;
  /** What one base unit was brought into stock at. Null when this document moved none. */
  readonly landedUnitCost: Amount | null;
  readonly lotNumber: string | null;
  readonly productionDate: string | null;
  readonly expiryDate: string | null;
  readonly sources: readonly { readonly lineId: string; readonly quantity: Amount }[];
}

/** All that a validated purchase document says, as our own registration of it. */
export interface PurchaseDocumentRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly dossierId: string;
  readonly type: string;
  readonly seriesId: string;
  readonly fiscalYear: number;
  readonly numberValue: string;
  readonly number: string;
  readonly supplierNumber: string | null;
  readonly supplierDate: string | null;
  readonly correctsId: string | null;
  readonly returnsGoods: boolean;
  readonly issueDate: string;
  readonly dueDate: string | null;
  readonly expectedOn: string | null;
  readonly establishmentId: string | null;
  readonly partnerId: string;
  readonly supplierLegalName: string | null;
  readonly supplierRc: string | null;
  readonly supplierNif: string | null;
  readonly warehouseId: string | null;
  readonly importFileId: string | null;
  readonly paymentMode: string | null;
  readonly currencyCode: string;
  readonly exchangeRate: Amount;
  readonly lines: readonly PurchaseLineRecord[];
  readonly taxes: readonly {
    readonly tvaCode: string;
    readonly tvaRate: Amount;
    readonly baseHt: Amount;
    readonly tvaAmount: Amount;
    readonly isDeductible: boolean;
    readonly nonDeductibleReason: string | null;
  }[];
  readonly discountAmount: Amount;
  readonly totalHt: Amount;
  readonly totalTva: Amount;
  readonly totalTtc: Amount;
  readonly stampDuty: Amount;
  readonly packagingDepositTotal: Amount;
  readonly netPayable: Amount;
  readonly notes: string | null;
  readonly sources: readonly { readonly kind: string; readonly documentId: string }[];
  readonly ruleset: RulesetStamp & { readonly id: string };
  readonly validatedById: string | null;
  readonly validatedAt: string;
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** `purchase_document.v1` of fiscal-dz.md, section 3. A changed layout needs a `v2`. */
export const purchaseDocumentPayload = (d: PurchaseDocumentRecord) => ({
  schema: 'purchase_document.v1',
  id: d.id,
  tenant_id: d.tenantId,
  dossier_id: d.dossierId,
  type: d.type,
  series_id: d.seriesId,
  fiscal_year: String(d.fiscalYear),
  number_value: d.numberValue,
  number: d.number,
  supplier_number: d.supplierNumber,
  supplier_date: d.supplierDate,
  corrects_id: d.correctsId,
  returns_goods: d.returnsGoods,
  issue_date: d.issueDate,
  due_date: d.dueDate,
  expected_on: d.expectedOn,
  establishment_id: d.establishmentId,
  partner_id: d.partnerId,
  supplier_legal_name: d.supplierLegalName,
  supplier_rc: d.supplierRc,
  supplier_nif: d.supplierNif,
  warehouse_id: d.warehouseId,
  import_file_id: d.importFileId,
  payment_mode: d.paymentMode,
  currency_code: d.currencyCode,
  exchange_rate: toFactor(d.exchangeRate),
  lines: [...d.lines]
    .sort((a, b) => a.lineNo - b.lineNo)
    .map((l) => ({
      id: l.id,
      line_no: String(l.lineNo),
      product_id: l.productId,
      packaging_id: l.packagingId,
      warehouse_id: l.warehouseId,
      description: l.description,
      packaging_quantity: toAmount(l.packagingQuantity),
      quantity: toAmount(l.quantity),
      unit_price_ht: toAmount(l.unitPriceHt),
      discount_rate: toAmount(l.discountRate),
      discount_amount: toAmount(l.discountAmount),
      line_ht: toAmount(l.lineHt),
      tva_code: l.tvaCode,
      tva_rate: toAmount(l.tvaRate),
      landed_unit_cost: l.landedUnitCost === null ? null : toAmount(l.landedUnitCost),
      lot_number: l.lotNumber,
      production_date: l.productionDate,
      expiry_date: l.expiryDate,
      sources: [...l.sources]
        .sort((a, b) => byText(a.lineId, b.lineId))
        .map((s) => ({ line_id: s.lineId, quantity: toAmount(s.quantity) })),
    })),
  taxes: [...d.taxes]
    .sort((a, b) => byText(a.tvaCode, b.tvaCode))
    .map((t) => ({
      tva_code: t.tvaCode,
      tva_rate: toAmount(t.tvaRate),
      base_ht: toAmount(t.baseHt),
      tva_amount: toAmount(t.tvaAmount),
      is_deductible: t.isDeductible,
      non_deductible_reason: t.nonDeductibleReason,
    })),
  discount_amount: toAmount(d.discountAmount),
  total_ht: toAmount(d.totalHt),
  total_tva: toAmount(d.totalTva),
  total_ttc: toAmount(d.totalTtc),
  stamp_duty: toAmount(d.stampDuty),
  packaging_deposit_total: toAmount(d.packagingDepositTotal),
  net_payable: toAmount(d.netPayable),
  notes: d.notes,
  sources: [...d.sources]
    .sort((a, b) => byText(a.kind, b.kind) || byText(a.documentId, b.documentId))
    .map((s) => ({ kind: s.kind, document_id: s.documentId })),
  ruleset: rulesetStamp(d.ruleset),
  validated_by_id: d.validatedById,
  validated_at: d.validatedAt,
});
