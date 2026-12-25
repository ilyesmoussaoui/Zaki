import type { PurchaseDocumentRecord } from '@zaki/fiscal-engine';
import { Prisma, type $Enums, type TenantTx } from '../../platform/database/index.js';
import type { DossierContext } from '../../platform/kernel/index.js';
import { D, dateOrNull, dateText, notFound, type Exact } from '../catalog-colisage/index.js';

export type Company = Pick<DossierContext, 'tenantId' | 'dossierId'>;

const parts = {
  partner: true,
  ruleset: { select: { code: true, version: true, contentSha256: true } },
  validatedBy: { select: { fullName: true } },
  purchaseDocumentLines: {
    include: {
      product: { select: { sku: true, nameFr: true, nameAr: true, kind: true, tracksLots: true } },
      packaging: true,
      purchaseLineLinksAsTargetLine: true,
    },
    orderBy: { lineNo: 'asc' },
  },
  purchaseDocumentTaxes: { orderBy: [{ tvaRate: 'desc' }, { tvaCode: 'asc' }] },
  purchaseDocumentLinksAsTarget: { include: { source: true } },
  purchaseDocumentLinksAsSource: {
    where: { target: { status: { not: 'DISCARDED' } } },
    include: { target: true },
  },
} satisfies Prisma.PurchaseDocumentInclude;
export type DocumentRow = Prisma.PurchaseDocumentGetPayload<{ include: typeof parts }>;
export type LineRow = DocumentRow['purchaseDocumentLines'][number];

export const findDocuments = (
  tx: TenantTx,
  dossierId: string,
  ids: readonly string[],
): Promise<DocumentRow[]> =>
  tx.purchaseDocument.findMany({
    where: { dossierId, id: { in: [...ids] } },
    include: parts,
    orderBy: { id: 'asc' },
  });

/** False for an invoice of charges only. */
export const hasGoods = async (tx: TenantTx, documentId: string): Promise<boolean> =>
  (await tx.purchaseDocumentLine.count({
    where: { documentId, product: { kind: 'GOODS' } },
  })) > 0;

/** For the verifier, which checks every company of a customer. */
export const findAnywhere = (tx: TenantTx, ids: readonly string[]): Promise<DocumentRow[]> =>
  tx.purchaseDocument.findMany({ where: { id: { in: [...ids] } }, include: parts });

export async function readDocument(
  tx: TenantTx,
  dossierId: string,
  id: string,
): Promise<DocumentRow> {
  const [row] = await findDocuments(tx, dossierId, [id]);
  if (!row) throw notFound();
  return row;
}

/** Locked until the commit, so a draft cannot change while it is being validated. */
export async function lockDocument(tx: TenantTx, at: Company, id: string): Promise<DocumentRow> {
  await tx.$queryRaw`
    SELECT id FROM purchase_documents
     WHERE tenant_id = ${at.tenantId}::uuid AND id = ${id}::uuid FOR NO KEY UPDATE`;
  return readDocument(tx, at.dossierId, id);
}

/** What validated documents have already taken from a line. */
export interface LineUse {
  readonly documentId: string;
  readonly documentType: $Enums.PurchaseDocumentType;
  readonly documentStatus: $Enums.DocumentStatus;
  readonly partnerId: string;
  readonly warehouseId: string | null;
  readonly productId: string | null;
  readonly quantity: Exact;
  readonly lineHt: Exact;
  /** Received, invoiced or returned, in base units. */
  readonly used: Exact;
  /** Credited, whether goods went back or only the price changed. */
  readonly creditedHt: Exact;
}
export async function lineUse(
  tx: TenantTx,
  at: Company,
  lineIds: readonly string[],
): Promise<Map<string, LineUse>> {
  if (lineIds.length === 0) return new Map();
  const rows = await tx.$queryRaw<
    {
      id: string;
      document_id: string;
      type: $Enums.PurchaseDocumentType;
      status: $Enums.DocumentStatus;
      partner_id: string;
      warehouse_id: string | null;
      product_id: string | null;
      quantity: Prisma.Decimal;
      line_ht: Prisma.Decimal;
      used: Prisma.Decimal;
      credited_ht: Prisma.Decimal;
    }[]
  >`
    SELECT l.id, l.document_id, d.type, d.status, d.partner_id, l.warehouse_id, l.product_id,
           l.quantity, l.line_ht, coalesce(u.used, 0) AS used, coalesce(u.credited_ht, 0) AS credited_ht
      FROM purchase_document_lines l
      JOIN purchase_documents d ON d.tenant_id = l.tenant_id AND d.id = l.document_id
      LEFT JOIN LATERAL (
        SELECT sum(k.quantity) FILTER (WHERE t.type <> 'AVOIR_FOURNISSEUR' OR t.returns_goods) AS used,
               sum(tl.line_ht) FILTER (WHERE t.type = 'AVOIR_FOURNISSEUR') AS credited_ht
          FROM purchase_line_links k
          JOIN purchase_document_lines tl ON tl.tenant_id = k.tenant_id AND tl.id = k.target_line_id
          JOIN purchase_documents t ON t.tenant_id = tl.tenant_id AND t.id = tl.document_id
         WHERE k.tenant_id = l.tenant_id AND k.source_line_id = l.id AND t.status = 'VALIDATED') u ON true
     WHERE l.tenant_id = ${at.tenantId}::uuid AND l.dossier_id = ${at.dossierId}::uuid
       AND l.id = ANY(${[...lineIds]}::uuid[])`;
  return new Map(
    rows.map((r) => [
      r.id,
      {
        documentId: r.document_id,
        documentType: r.type,
        documentStatus: r.status,
        partnerId: r.partner_id,
        warehouseId: r.warehouse_id,
        productId: r.product_id,
        quantity: D(r.quantity),
        lineHt: D(r.line_ht),
        used: D(r.used),
        creditedHt: D(r.credited_ht),
      },
    ]),
  );
}

const missing = (what: string): never => {
  throw new Error(`A validated purchase has ${what}`);
};
/** What is hashed. Used when validating and by the verifier, so both read the same columns. */
export const recordOf = (row: DocumentRow): PurchaseDocumentRecord => ({
  id: row.id,
  tenantId: row.tenantId,
  dossierId: row.dossierId,
  type: row.type,
  seriesId: row.seriesId ?? missing('a series'),
  fiscalYear: row.fiscalYear ?? missing('a year'),
  numberValue: row.numberValue?.toString() ?? missing('a number'),
  number: row.number ?? missing('a number'),
  supplierNumber: row.supplierNumber,
  supplierDate: dateOrNull(row.supplierDate),
  correctsId: row.correctsId,
  returnsGoods: row.returnsGoods,
  issueDate: dateText(row.issueDate),
  dueDate: dateOrNull(row.dueDate),
  expectedOn: dateOrNull(row.expectedOn),
  establishmentId: row.establishmentId,
  partnerId: row.partnerId,
  supplierLegalName: row.supplierLegalName,
  supplierRc: row.supplierRc,
  supplierNif: row.supplierNif,
  warehouseId: row.warehouseId,
  importFileId: row.importFileId,
  paymentMode: row.paymentMode,
  currencyCode: row.currencyCode,
  exchangeRate: row.exchangeRate.toFixed(8),
  lines: row.purchaseDocumentLines.map((l) => ({
    id: l.id,
    lineNo: l.lineNo,
    productId: l.productId,
    packagingId: l.packagingId,
    warehouseId: l.warehouseId,
    description: l.description,
    packagingQuantity: l.packagingQuantity.toFixed(4),
    quantity: l.quantity.toFixed(4),
    unitPriceHt: l.unitPriceHt.toFixed(4),
    discountRate: l.discountRate.toFixed(4),
    discountAmount: l.discountAmount.toFixed(4),
    lineHt: l.lineHt.toFixed(4),
    tvaCode: l.tvaCode,
    tvaRate: l.tvaRate.toFixed(4),
    landedUnitCost: l.landedUnitCost?.toFixed(4) ?? null,
    lotNumber: l.lotNumber,
    productionDate: dateOrNull(l.productionDate),
    expiryDate: dateOrNull(l.expiryDate),
    sources: l.purchaseLineLinksAsTargetLine.map((k) => ({
      lineId: k.sourceLineId,
      quantity: k.quantity.toFixed(4),
    })),
  })),
  taxes: row.purchaseDocumentTaxes.map((t) => ({
    tvaCode: t.tvaCode,
    tvaRate: t.tvaRate.toFixed(4),
    baseHt: t.baseHt.toFixed(4),
    tvaAmount: t.tvaAmount.toFixed(4),
    isDeductible: t.isDeductible,
    nonDeductibleReason: t.nonDeductibleReason,
  })),
  discountAmount: row.discountAmount.toFixed(4),
  totalHt: row.totalHt.toFixed(4),
  totalTva: row.totalTva.toFixed(4),
  totalTtc: row.totalTtc.toFixed(4),
  stampDuty: row.stampDuty.toFixed(4),
  packagingDepositTotal: row.packagingDepositTotal.toFixed(4),
  netPayable: row.netPayable.toFixed(4),
  notes: row.notes,
  sources: row.purchaseDocumentLinksAsTarget.map((k) => ({
    kind: k.kind,
    documentId: k.sourceId,
  })),
  ruleset: {
    id: row.rulesetId ?? missing('a ruleset'),
    code: row.ruleset?.code ?? missing('a ruleset'),
    version: row.ruleset?.version ?? missing('a ruleset'),
    contentSha256: row.ruleset?.contentSha256 ?? missing('a ruleset'),
  },
  validatedById: row.validatedById,
  validatedAt: row.validatedAt?.toISOString() ?? missing('a time'),
});
