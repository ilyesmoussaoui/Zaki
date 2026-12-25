import type { CanonicalValue } from '../canonical.js';
import { toAmount, type Amount } from '../decimal.js';
import { rulesetStamp, type RulesetStamp } from './ruleset-stamp.js';

/** The legal snapshot of one side, as printed. */
export interface SalesPartyRecord {
  readonly legalName: string;
  readonly legalNameAr: string | null;
  readonly legalForm: string | null;
  readonly activity: string | null;
  readonly address: string;
  readonly addressAr: string | null;
  readonly rc: string | null;
  readonly nif: string | null;
  readonly nis: string | null;
  readonly ai: string | null;
  readonly shareCapital: Amount | null;
  readonly phone: string | null;
  readonly bankAccount: string | null;
}

export interface SalesLineRecord {
  readonly id: string;
  readonly lineNo: number;
  /** Null for a free-text line. */
  readonly productId: string | null;
  readonly packagingId: string | null;
  readonly warehouseId: string | null;
  readonly description: string;
  readonly descriptionAr: string | null;
  readonly packagingLabel: string | null;
  /** As sold, for example 12 cartons. */
  readonly packagingQuantity: Amount;
  /** The same in base units. */
  readonly quantity: Amount;
  /** For one unit of the packaging. */
  readonly unitPriceHt: Amount;
  readonly discountRate: Amount;
  readonly discountAmount: Amount;
  readonly isFreeGoods: boolean;
  readonly promotionId: string | null;
  readonly freeForLineId: string | null;
  readonly globalDiscountShare: Amount;
  readonly lineHt: Amount;
  readonly tvaCode: string;
  readonly tvaRate: Amount;
  readonly lots: readonly { readonly lotId: string; readonly quantity: Amount }[];
  /** Lines of earlier documents that this one delivers, invoices or credits, in base units. */
  readonly sources: readonly { readonly lineId: string; readonly quantity: Amount }[];
}

/**
 * All that a validated sales document says, enough to rebuild its rows. An office document and
 * one made on a van give the same record, so both are hashed and checked the same way.
 *
 * Left out: costs, which are confidential and hashed with the stock operation, and everything
 * that changes later (settled, credited, delivered, print count).
 */
export interface SalesDocumentRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly dossierId: string;
  readonly type: 'DEVIS' | 'BC' | 'BL' | 'FACTURE' | 'AVOIR';
  readonly seriesId: string;
  readonly fiscalYear: number;
  /** Plain digits. */
  readonly numberValue: string;
  readonly number: string;
  readonly invoiceKind: 'STANDARD' | 'RECAPITULATIVE' | null;
  readonly avoirKind: 'FULL' | 'PARTIAL' | null;
  readonly avoirReason:
    | 'RETURN'
    | 'PRICE_CORRECTION'
    | 'QUANTITY_CORRECTION'
    | 'DISCOUNT'
    | 'CANCELLATION'
    | 'OTHER'
    | null;
  /** The Facture that an avoir corrects. */
  readonly corrects: {
    readonly id: string;
    readonly number: string;
    readonly issueDate: string;
  } | null;
  readonly issueDate: string;
  readonly dueDate: string | null;
  readonly validUntil: string | null;
  readonly deliveryDate: string | null;
  readonly periodStart: string | null;
  readonly periodEnd: string | null;
  readonly channel: 'OFFICE' | 'COUNTER' | 'VAN' | 'PORTAL' | 'RECOVERED';
  readonly establishmentId: string | null;
  readonly partnerId: string;
  readonly warehouseId: string | null;
  readonly salesRepId: string | null;
  readonly tourId: string | null;
  readonly priceTierId: string | null;
  readonly paymentMode: string | null;
  readonly paymentReference: string | null;
  readonly blAuthorizationNo: string | null;
  readonly blAuthorizationDate: string | null;
  readonly deliveryAddress: string | null;
  readonly vehiclePlate: string | null;
  readonly driverName: string | null;
  readonly driverIdNumber: string | null;
  readonly customerOrderRef: string | null;
  readonly notes: string | null;
  readonly seller: SalesPartyRecord;
  readonly buyer: SalesPartyRecord;
  readonly lines: readonly SalesLineRecord[];
  readonly taxes: readonly {
    readonly tvaCode: string;
    readonly tvaRate: Amount;
    readonly baseHt: Amount;
    readonly tvaAmount: Amount;
    /** The part for services, whose TVA falls due when the client pays. */
    readonly serviceHt: Amount;
    readonly serviceTva: Amount;
    readonly exemptionReason: string | null;
  }[];
  readonly grossHt: Amount;
  readonly lineDiscountTotal: Amount;
  readonly globalDiscountRate: Amount;
  readonly globalDiscountAmount: Amount;
  readonly totalHt: Amount;
  readonly totalTva: Amount;
  readonly totalTtc: Amount;
  /** Printed when cash is collected at validation. The legal record is the receipt. */
  readonly stampDuty: Amount;
  readonly packagingDepositTotal: Amount;
  readonly netPayable: Amount;
  readonly amountInWordsFr: string | null;
  readonly amountInWordsAr: string | null;
  /** Earlier documents this one comes from. */
  readonly sources: readonly {
    readonly kind: 'CONVERTS' | 'INVOICES' | 'CORRECTS';
    readonly documentId: string;
  }[];
  readonly ruleset: RulesetStamp & { readonly id: string };
  readonly validatedById: string | null;
  /** UTC with milliseconds. */
  readonly validatedAt: string;
}

const optional = (value: Amount | null) => (value === null ? null : toAmount(value));
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

const party = (p: SalesPartyRecord): CanonicalValue => ({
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
  share_capital: optional(p.shareCapital),
  phone: p.phone,
  bank_account: p.bankAccount,
});

const line = (l: SalesLineRecord): CanonicalValue => ({
  id: l.id,
  line_no: String(l.lineNo),
  product_id: l.productId,
  packaging_id: l.packagingId,
  warehouse_id: l.warehouseId,
  description: l.description,
  description_ar: l.descriptionAr,
  packaging_label: l.packagingLabel,
  packaging_quantity: toAmount(l.packagingQuantity),
  quantity: toAmount(l.quantity),
  unit_price_ht: toAmount(l.unitPriceHt),
  discount_rate: toAmount(l.discountRate),
  discount_amount: toAmount(l.discountAmount),
  is_free_goods: l.isFreeGoods,
  promotion_id: l.promotionId,
  free_for_line_id: l.freeForLineId,
  global_discount_share: toAmount(l.globalDiscountShare),
  line_ht: toAmount(l.lineHt),
  tva_code: l.tvaCode,
  tva_rate: toAmount(l.tvaRate),
  lots: [...l.lots]
    .sort((a, b) => byText(a.lotId, b.lotId))
    .map((lot) => ({ lot_id: lot.lotId, quantity: toAmount(lot.quantity) })),
  sources: [...l.sources]
    .sort((a, b) => byText(a.lineId, b.lineId))
    .map((s) => ({ line_id: s.lineId, quantity: toAmount(s.quantity) })),
});

/** `sales_document.v1` of fiscal-dz.md, section 3. A changed layout needs a `v2`. */
export const salesDocumentPayload = (d: SalesDocumentRecord) => ({
  schema: 'sales_document.v1',
  id: d.id,
  tenant_id: d.tenantId,
  dossier_id: d.dossierId,
  type: d.type,
  series_id: d.seriesId,
  fiscal_year: String(d.fiscalYear),
  number_value: d.numberValue,
  number: d.number,
  invoice_kind: d.invoiceKind,
  avoir_kind: d.avoirKind,
  avoir_reason: d.avoirReason,
  corrects: d.corrects && {
    id: d.corrects.id,
    number: d.corrects.number,
    issue_date: d.corrects.issueDate,
  },
  issue_date: d.issueDate,
  due_date: d.dueDate,
  valid_until: d.validUntil,
  delivery_date: d.deliveryDate,
  period_start: d.periodStart,
  period_end: d.periodEnd,
  channel: d.channel,
  establishment_id: d.establishmentId,
  partner_id: d.partnerId,
  warehouse_id: d.warehouseId,
  sales_rep_id: d.salesRepId,
  tour_id: d.tourId,
  price_tier_id: d.priceTierId,
  payment_mode: d.paymentMode,
  payment_reference: d.paymentReference,
  bl_authorization_no: d.blAuthorizationNo,
  bl_authorization_date: d.blAuthorizationDate,
  delivery_address: d.deliveryAddress,
  vehicle_plate: d.vehiclePlate,
  driver_name: d.driverName,
  driver_id_number: d.driverIdNumber,
  customer_order_ref: d.customerOrderRef,
  notes: d.notes,
  seller: party(d.seller),
  buyer: party(d.buyer),
  lines: [...d.lines].sort((a, b) => a.lineNo - b.lineNo).map(line),
  taxes: [...d.taxes]
    .sort((a, b) => byText(a.tvaCode, b.tvaCode))
    .map((t) => ({
      tva_code: t.tvaCode,
      tva_rate: toAmount(t.tvaRate),
      base_ht: toAmount(t.baseHt),
      tva_amount: toAmount(t.tvaAmount),
      service_ht: toAmount(t.serviceHt),
      service_tva: toAmount(t.serviceTva),
      exemption_reason: t.exemptionReason,
    })),
  gross_ht: toAmount(d.grossHt),
  line_discount_total: toAmount(d.lineDiscountTotal),
  global_discount_rate: toAmount(d.globalDiscountRate),
  global_discount_amount: toAmount(d.globalDiscountAmount),
  total_ht: toAmount(d.totalHt),
  total_tva: toAmount(d.totalTva),
  total_ttc: toAmount(d.totalTtc),
  stamp_duty: toAmount(d.stampDuty),
  packaging_deposit_total: toAmount(d.packagingDepositTotal),
  net_payable: toAmount(d.netPayable),
  amount_in_words_fr: d.amountInWordsFr,
  amount_in_words_ar: d.amountInWordsAr,
  sources: [...d.sources]
    .sort((a, b) => byText(a.kind, b.kind) || byText(a.documentId, b.documentId))
    .map((s) => ({ kind: s.kind, document_id: s.documentId })),
  ruleset: rulesetStamp(d.ruleset),
  validated_by_id: d.validatedById,
  validated_at: d.validatedAt,
});
