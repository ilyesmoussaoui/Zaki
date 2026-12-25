import type { TenantTx } from '../../../platform/database/index.js';
import type { DossierContext } from '../../../platform/kernel/index.js';
import { D, dateColumn, dateOrNull, dateText, text4 } from '../../catalog-colisage/index.js';
import type { DeclarationProbe } from '../../fiscal-dz/index.js';
import * as repo from '../repository.js';

/** For treasury: figures it may show or check without reading purchase tables. */
export const purchaseReader = {
  /** Validated avoirs of a supplier invoice. Their TVA was already given back. */
  async avoirsOf(tx: TenantTx, purchaseDocumentId: string): Promise<readonly string[]> {
    const rows = await tx.purchaseDocument.findMany({
      where: { correctsId: purchaseDocumentId, status: 'VALIDATED' },
      select: { id: true },
      orderBy: { id: 'asc' },
    });
    return rows.map((row) => row.id);
  },

  /** Number of each document as the supplier printed it, or ours without one. */
  async references(
    tx: TenantTx,
    documentIds: readonly string[],
  ): Promise<ReadonlyMap<string, string | null>> {
    const rows = await tx.purchaseDocument.findMany({
      where: { id: { in: [...documentIds] } },
      select: { id: true, number: true, supplierNumber: true },
    });
    return new Map(rows.map((row) => [row.id, row.supplierNumber ?? row.number]));
  },
};

/** For the monthly return: supplier invoices of the period that nobody has validated yet. */
export const countInvoicesInDraft = (
  tx: TenantTx,
  scope: { readonly dossierId: string; readonly from: string; readonly to: string },
): Promise<number> =>
  tx.purchaseDocument.count({
    where: {
      dossierId: scope.dossierId,
      type: { in: ['FACTURE_FOURNISSEUR', 'AVOIR_FOURNISSEUR'] },
      status: 'DRAFT',
      supplierDate: { gte: dateColumn(scope.from), lte: dateColumn(scope.to) },
    },
  });

/** The same, as the G50 screen asks for it. */
export const purchaseDeclarationCheck: DeclarationProbe = async (tx, scope) => {
  const count = await countInvoicesInDraft(tx, scope);
  return count > 0
    ? [{ code: 'PURCHASES_NOT_ENTERED', severity: 'WARNING', count, params: {} }]
    : [];
};

/**
 * An order or a receipt as the print engine wants it, without the company. Null for a supplier's
 * own invoice: we never print a document that somebody else issued.
 */
export async function purchaseDocumentPrint(tx: TenantTx, ctx: DossierContext, id: string) {
  const [row] = await repo.findDocuments(tx, ctx.dossierId, [id]);
  if (!row || (row.type !== 'BON_COMMANDE' && row.type !== 'BON_RECEPTION')) return null;
  const { partner } = row;
  const codes = new Map(
    (await tx.supplierProduct.findMany({ where: { partnerId: partner.id } })).map((item) => [
      item.productId,
      item.supplierSku,
    ]),
  );
  const warehouse = row.warehouseId
    ? await tx.warehouse.findFirst({ where: { id: row.warehouseId } })
    : null;
  const sources = row.purchaseDocumentLinksAsTarget.flatMap(({ source }) =>
    source.number ? [{ number: source.number, issueDate: dateText(source.issueDate) }] : [],
  );
  const slip = dateOrNull(row.supplierDate);
  return {
    type: 'PURCHASE_DOCUMENT' as const,
    documentType: row.type,
    number: row.number,
    issueDate: dateText(row.issueDate),
    expectedDate: dateOrNull(row.expectedOn),
    supplier: {
      // The name is frozen with the document. The rest only helps to reach the supplier.
      legalName: row.supplierLegalName ?? partner.legalName,
      legalNameAr: partner.legalNameAr,
      legalForm: partner.legalForm,
      activity: partner.activityLabel,
      address: partner.address ?? '',
      addressAr: partner.addressAr,
      rc: row.supplierRc ?? partner.rc,
      nif: row.supplierNif ?? partner.nif,
      nis: partner.nis,
      ai: partner.ai,
      phone: partner.phone,
      email: partner.email,
    },
    deliveryAddress: warehouse ? (warehouse.address ?? warehouse.name) : null,
    sources: [
      ...sources,
      ...(row.supplierNumber && slip ? [{ number: row.supplierNumber, issueDate: slip }] : []),
    ],
    lines: row.purchaseDocumentLines.map((line) => ({
      reference: line.product?.sku ?? null,
      supplierReference: codes.get(line.productId ?? '') ?? null,
      description: line.description,
      descriptionAr: line.product?.nameAr ?? null,
      packagingLabel: line.packaging?.nameFr ?? null,
      quantity: line.packagingQuantity.toFixed(4),
      unitPriceHt: line.unitPriceHt.toFixed(4),
      discountRate: line.discountRate.toFixed(4),
      lineHt: text4(D(line.lineHt)),
      tvaRate: line.tvaRate.toFixed(4),
      lots: line.lotNumber
        ? [{ code: line.lotNumber, expiryDate: dateOrNull(line.expiryDate) }]
        : [],
    })),
    totals: {
      totalHt: row.totalHt.toFixed(4),
      totalTva: row.totalTva.toFixed(4),
      totalTtc: row.totalTtc.toFixed(4),
    },
    notes: row.notes,
    proof:
      row.sequenceNo !== null && row.recordHash !== null
        ? { sequenceNo: row.sequenceNo.toString(), recordHash: row.recordHash }
        : null,
  };
}
