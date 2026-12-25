import {
  salesDocumentPayload,
  type SalesDocumentRecord,
  type SalesPartyRecord,
} from '@zaki/fiscal-engine';
import type { TenantTx } from '../../../platform/database/index.js';
import type { ChainSerializer } from '../../audit-isca/index.js';
import { fromDbDate, fromNullableDate } from '../domain/calendar.js';
import { findAnyDocuments, type DocumentRow } from '../repository/documents.js';

/** What a document gets at the moment of validation. Until then its row does not hold them. */
export interface LegalIdentity {
  readonly seriesId: string;
  readonly fiscalYear: number;
  readonly numberValue: bigint;
  readonly number: string;
  readonly validatedById: string | null;
  readonly validatedAt: Date;
}

function legalOf(row: DocumentRow): LegalIdentity {
  const { seriesId, fiscalYear, numberValue, number, validatedById, validatedAt } = row;
  if (!seriesId || !fiscalYear || numberValue === null || !number || !validatedAt) {
    throw new Error(`Document ${row.id} is not validated`);
  }
  return { seriesId, fiscalYear, numberValue, number, validatedById, validatedAt };
}

function partyOf(row: DocumentRow, role: 'SELLER' | 'BUYER'): SalesPartyRecord {
  const found = row.salesDocumentParties.find((party) => party.role === role);
  if (!found) throw new Error(`Document ${row.id} has no ${role} snapshot`);
  return found;
}

/**
 * The document as it is hashed, read from its rows. Validation and the verifier both call this,
 * so a row changed behind our back always gives another hash.
 */
export function recordOf(
  row: DocumentRow,
  legal: LegalIdentity = legalOf(row),
): SalesDocumentRecord {
  const { ruleset } = row;
  if (!ruleset?.contentSha256) throw new Error(`Document ${row.id} has no published ruleset`);
  if (row.corrects && !row.corrects.number) throw new Error('An avoir corrects a numbered invoice');
  return {
    id: row.id,
    tenantId: row.tenantId,
    dossierId: row.dossierId,
    type: row.type,
    seriesId: legal.seriesId,
    fiscalYear: legal.fiscalYear,
    numberValue: legal.numberValue.toString(),
    number: legal.number,
    invoiceKind: row.invoiceKind,
    avoirKind: row.avoirKind,
    avoirReason: row.avoirReason,
    corrects: row.corrects && {
      id: row.corrects.id,
      number: row.corrects.number ?? '',
      issueDate: fromDbDate(row.corrects.issueDate),
    },
    issueDate: fromDbDate(row.issueDate),
    dueDate: fromNullableDate(row.dueDate),
    validUntil: fromNullableDate(row.validUntil),
    deliveryDate: fromNullableDate(row.deliveryDate),
    periodStart: fromNullableDate(row.periodStart),
    periodEnd: fromNullableDate(row.periodEnd),
    channel: row.channel,
    establishmentId: row.establishmentId,
    partnerId: row.partnerId,
    warehouseId: row.warehouseId,
    salesRepId: row.salesRepId,
    tourId: row.tourId,
    priceTierId: row.priceTierId,
    paymentMode: row.paymentMode,
    paymentReference: row.paymentReference,
    blAuthorizationNo: row.blAuthorizationNo,
    blAuthorizationDate: fromNullableDate(row.blAuthorizationDate),
    deliveryAddress: row.deliveryAddress,
    vehiclePlate: row.vehiclePlate,
    driverName: row.driverName,
    driverIdNumber: row.driverIdNumber,
    customerOrderRef: row.customerOrderRef,
    notes: row.notes,
    seller: partyOf(row, 'SELLER'),
    buyer: partyOf(row, 'BUYER'),
    lines: row.salesDocumentLines.map((line) => ({
      ...line,
      lots: line.salesLineLots,
      sources: line.salesLineLinksAsTargetLine.map((link) => ({
        lineId: link.sourceLineId,
        quantity: link.quantity,
      })),
    })),
    taxes: row.salesDocumentTaxes,
    grossHt: row.grossHt,
    lineDiscountTotal: row.lineDiscountTotal,
    globalDiscountRate: row.globalDiscountRate,
    globalDiscountAmount: row.globalDiscountAmount,
    totalHt: row.totalHt,
    totalTva: row.totalTva,
    totalTtc: row.totalTtc,
    stampDuty: row.stampDuty,
    packagingDepositTotal: row.packagingDepositTotal,
    netPayable: row.netPayable,
    amountInWordsFr: row.amountInWordsFr,
    amountInWordsAr: row.amountInWordsAr,
    sources: row.salesDocumentLinksAsTarget.map((link) => ({
      kind: link.kind,
      documentId: link.sourceId,
    })),
    ruleset: { ...ruleset, contentSha256: ruleset.contentSha256 },
    validatedById: legal.validatedById,
    validatedAt: legal.validatedAt.toISOString(),
  };
}

export const salesDocumentSerializer: ChainSerializer = {
  type: 'SALES_DOCUMENT',
  async payloads(tx: TenantTx, ids: readonly string[]) {
    const rows = await findAnyDocuments(tx, ids);
    return new Map(rows.map((row) => [row.id, salesDocumentPayload(recordOf(row))]));
  },
};
