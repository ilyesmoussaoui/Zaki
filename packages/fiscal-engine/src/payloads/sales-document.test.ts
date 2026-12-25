import { describe, expect, it } from 'vitest';
import { canonicalize } from '../canonical.js';
import {
  salesDocumentPayload,
  type SalesDocumentRecord,
  type SalesLineRecord,
  type SalesPartyRecord,
} from './sales-document.js';

const party: SalesPartyRecord = {
  legalName: 'SARL Atlas Distribution',
  legalNameAr: 'أطلس للتوزيع',
  legalForm: 'SARL',
  activity: 'Commerce de gros',
  address: '12 rue des Frères, Alger',
  addressAr: null,
  rc: '16/00-0000001B27',
  nif: '001616090123456',
  nis: '001616010000001',
  ai: null,
  shareCapital: null,
  phone: null,
  bankAccount: null,
};
const line = (id: string, lineNo: number): SalesLineRecord => ({
  id,
  lineNo,
  productId: 'p1',
  packagingId: 'k1',
  warehouseId: 'w1',
  description: 'Huile 5 L',
  descriptionAr: null,
  packagingLabel: 'Carton × 4',
  packagingQuantity: '12',
  quantity: '48',
  unitPriceHt: '2450.5',
  discountRate: '0',
  discountAmount: '0',
  isFreeGoods: false,
  promotionId: null,
  freeForLineId: null,
  globalDiscountShare: '0',
  lineHt: '29406',
  tvaCode: 'TVA19',
  tvaRate: '19',
  lots: [
    { lotId: 'b', quantity: '8' },
    { lotId: 'a', quantity: '40' },
  ],
  sources: [],
});
const record: SalesDocumentRecord = {
  id: 'd1',
  tenantId: 't1',
  dossierId: 'c1',
  type: 'FACTURE',
  seriesId: 's1',
  fiscalYear: 2027,
  numberValue: '1',
  number: 'FAC-2027-000001',
  invoiceKind: 'STANDARD',
  avoirKind: null,
  avoirReason: null,
  corrects: null,
  issueDate: '2027-03-10',
  dueDate: '2027-04-10',
  validUntil: null,
  deliveryDate: '2027-03-10',
  periodStart: null,
  periodEnd: null,
  channel: 'OFFICE',
  establishmentId: null,
  partnerId: 'b1',
  warehouseId: 'w1',
  salesRepId: null,
  tourId: null,
  priceTierId: null,
  paymentMode: 'ON_CREDIT',
  paymentReference: null,
  blAuthorizationNo: null,
  blAuthorizationDate: null,
  deliveryAddress: null,
  vehiclePlate: null,
  driverName: null,
  driverIdNumber: null,
  customerOrderRef: null,
  notes: null,
  seller: party,
  buyer: party,
  lines: [line('l2', 2), line('l1', 1)],
  taxes: [
    {
      tvaCode: 'TVA19',
      tvaRate: '19',
      baseHt: '58812',
      tvaAmount: '11174.28',
      serviceHt: '0',
      serviceTva: '0',
      exemptionReason: null,
    },
  ],
  grossHt: '58812',
  lineDiscountTotal: '0',
  globalDiscountRate: '0',
  globalDiscountAmount: '0',
  totalHt: '58812',
  totalTva: '11174.28',
  totalTtc: '69986.28',
  stampDuty: '0',
  packagingDepositTotal: '0',
  netPayable: '69986.28',
  amountInWordsFr: 'soixante-neuf mille…',
  amountInWordsAr: null,
  sources: [{ kind: 'INVOICES', documentId: 'bl1' }],
  ruleset: { id: 'r1', code: 'DZ-2027', version: 1, contentSha256: '0'.repeat(64) },
  validatedById: 'u1',
  validatedAt: '2027-03-10T09:00:00.000Z',
};
const text = (change: Partial<SalesDocumentRecord> = {}) =>
  canonicalize(salesDocumentPayload({ ...record, ...change }));

describe('sales_document.v1', () => {
  it('does not depend on the order or the scale in which rows are read', () => {
    const reordered = {
      lines: [...record.lines].reverse().map((l) => ({ ...l, lots: [...l.lots].reverse() })),
      totalTtc: '69986.2800',
    };
    expect(text(reordered)).toBe(text());
  });

  it('changes with every field that the document says', () => {
    const before = text();
    const other = (value: unknown): unknown => {
      if (typeof value === 'string') return /^[\d.]+$/.test(value) ? `${value}1` : `${value}x`;
      if (typeof value === 'number') return value + 1;
      if (typeof value === 'boolean') return !value;
      return '1';
    };
    /** Paths of every value in the record, however deep. */
    function* changed(node: unknown): Generator<[string, unknown]> {
      if (Array.isArray(node)) {
        for (const [i, item] of node.entries()) {
          for (const [path, value] of changed(item)) yield [`${i}.${path}`, node.with(i, value)];
        }
      } else if (typeof node === 'object' && node !== null) {
        for (const [key, item] of Object.entries(node)) {
          for (const [path, value] of changed(item)) {
            yield [`${key}${path && '.'}${path}`, { ...node, [key]: value }];
          }
        }
      } else yield ['', other(node)];
    }
    let count = 0;
    for (const [path, value] of changed(record)) {
      // `corrects` is an object or null, and the id of the ruleset is not printed anywhere.
      if (path === 'corrects' || path === 'ruleset.id') continue;
      expect(canonicalize(salesDocumentPayload(value as SalesDocumentRecord)), path).not.toBe(
        before,
      );
      count += 1;
    }
    expect(count).toBeGreaterThan(130);
  });
});
