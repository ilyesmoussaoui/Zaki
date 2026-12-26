import { Prisma, type $Enums, type TenantTx } from '../../../platform/database/index.js';
import { AppError, type DossierContext } from '../../../platform/kernel/index.js';
import { D, ZERO, type Money } from '../domain/money.js';

type Company = Pick<DossierContext, 'tenantId' | 'dossierId'>;

const everything = {
  partner: true,
  createdBy: { select: { fullName: true } },
  validatedBy: { select: { fullName: true } },
  ruleset: { select: { id: true, code: true, version: true, contentSha256: true } },
  corrects: { select: { id: true, number: true, issueDate: true } },
  salesDocumentParties: true,
  salesDocumentTaxes: { orderBy: [{ tvaRate: 'desc' }, { tvaCode: 'asc' }] },
  salesDocumentLinksAsTarget: { select: { sourceId: true, kind: true } },
  salesDocumentLines: {
    orderBy: { lineNo: 'asc' },
    include: {
      product: { select: { sku: true, kind: true, customFields: true } },
      packaging: { select: { nameAr: true } },
      salesLineLots: {
        include: { lot: { select: { lotNumber: true, expiryDate: true, status: true } } },
      },
      salesLineLinksAsTargetLine: {
        include: {
          sourceLine: {
            select: {
              id: true,
              documentId: true,
              quantity: true,
              packagingQuantity: true,
              unitPriceHt: true,
              discountRate: true,
              unitCost: true,
              document: {
                select: {
                  type: true,
                  number: true,
                  status: true,
                  fulfilmentStatus: true,
                  issueDate: true,
                  deliveryDate: true,
                  totalHt: true,
                  globalDiscountAmount: true,
                },
              },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.SalesDocumentInclude;

export type DocumentRow = Prisma.SalesDocumentGetPayload<{ include: typeof everything }>;
export type LineRow = DocumentRow['salesDocumentLines'][number];

export async function findDocuments(
  tx: TenantTx,
  dossierId: string,
  ids: readonly string[],
): Promise<DocumentRow[]> {
  return tx.salesDocument.findMany({
    where: { dossierId, id: { in: [...ids] } },
    include: everything,
  });
}

/** For the audit verifier, which reads the documents of a whole customer. */
export const findAnyDocuments = (tx: TenantTx, ids: readonly string[]): Promise<DocumentRow[]> =>
  tx.salesDocument.findMany({ where: { id: { in: [...ids] } }, include: everything });

export async function requireDocument(
  tx: TenantTx,
  dossierId: string,
  id: string,
): Promise<DocumentRow> {
  const [row] = await findDocuments(tx, dossierId, [id]);
  if (!row) throw new AppError('resource.not_found');
  return row;
}

/** Takes the version of a draft, which also locks it until the commit. */
export async function takeDraft(
  tx: TenantTx,
  dossierId: string,
  id: string,
  version: number,
): Promise<void> {
  const { count } = await tx.salesDocument.updateMany({
    where: { dossierId, id, version, status: 'DRAFT' },
    data: { version: { increment: 1 } },
  });
  if (count > 0) return;
  const row = await tx.salesDocument.findFirst({
    where: { dossierId, id },
    select: { status: true },
  });
  if (!row) throw new AppError('resource.not_found');
  if (row.status !== 'DRAFT') {
    throw new AppError('resource.invalid_state', { params: { state: row.status } });
  }
  throw new AppError('resource.version_conflict');
}

/**
 * How much of each line later validated documents have used, in base units.
 *
 * A price correction gives no quantity back. A cancelled invoice whose goods stayed with the
 * client leaves its delivery to be invoiced again. With `asOf`, later documents do not count.
 */
export async function usedQuantities(
  tx: TenantTx,
  c: Company,
  lineIds: readonly string[],
  asOf: string | null = null,
): Promise<Map<string, Money>> {
  const rows = await tx.$queryRaw<{ id: string; used: string }[]>`
    SELECT k.source_line_id AS id, sum(k.quantity - coalesce(freed.quantity, 0))::text AS used
      FROM sales_line_links k
      JOIN sales_document_lines s ON s.tenant_id = k.tenant_id AND s.id = k.source_line_id
      JOIN sales_documents source ON source.tenant_id = s.tenant_id AND source.id = s.document_id
      JOIN sales_document_lines t ON t.tenant_id = k.tenant_id AND t.id = k.target_line_id
      JOIN sales_documents target ON target.tenant_id = t.tenant_id AND target.id = t.document_id
      LEFT JOIN LATERAL (
        SELECT sum(r.quantity) AS quantity
          FROM sales_line_links r
          JOIN sales_document_lines a ON a.tenant_id = r.tenant_id AND a.id = r.target_line_id
          JOIN sales_documents avoir ON avoir.tenant_id = a.tenant_id AND avoir.id = a.document_id
         WHERE source.type = 'BL' AND r.tenant_id = k.tenant_id AND r.source_line_id = t.id
           AND avoir.type = 'AVOIR' AND avoir.status = 'VALIDATED'
           AND avoir.avoir_reason = 'CANCELLATION' AND a.warehouse_id IS NULL
           AND (${asOf}::date IS NULL OR avoir.issue_date <= ${asOf}::date)
      ) freed ON true
     WHERE k.tenant_id = ${c.tenantId}::uuid AND k.dossier_id = ${c.dossierId}::uuid
       AND k.source_line_id = ANY (${[...lineIds]}::uuid[]) AND target.status = 'VALIDATED'
       AND (${asOf}::date IS NULL OR target.issue_date <= ${asOf}::date)
       AND (target.avoir_reason IS NULL OR target.avoir_reason NOT IN ('PRICE_CORRECTION', 'DISCOUNT'))
     GROUP BY k.source_line_id`;
  const used = new Map(rows.map((row) => [row.id, D(row.used)]));
  return new Map(lineIds.map((id) => [id, used.get(id) ?? ZERO]));
}

/** What earlier avoirs took from an invoice, line by line and TVA code by TVA code. */
export async function creditedSoFar(tx: TenantTx, c: Company, invoiceId: string) {
  const avoirs = await tx.salesDocument.findMany({
    where: { dossierId: c.dossierId, correctsId: invoiceId, type: 'AVOIR', status: 'VALIDATED' },
    select: {
      avoirReason: true,
      totalTtc: true,
      salesDocumentTaxes: { select: { tvaCode: true, tvaAmount: true, serviceTva: true } },
      salesDocumentLines: {
        select: {
          lineHt: true,
          salesLineLinksAsTargetLine: { select: { sourceLineId: true, quantity: true } },
        },
      },
    },
  });
  const lines = avoirs.flatMap((avoir) =>
    avoir.salesDocumentLines.flatMap((line) =>
      line.salesLineLinksAsTargetLine.map((link) => ({
        reason: avoir.avoirReason,
        lineId: link.sourceLineId,
        quantity: D(link.quantity),
        ht: D(line.lineHt),
      })),
    ),
  );
  return {
    lines,
    taxes: avoirs.flatMap((avoir) =>
      avoir.salesDocumentTaxes.map((tax) => ({
        tvaCode: tax.tvaCode,
        tva: D(tax.tvaAmount),
        serviceTva: D(tax.serviceTva),
      })),
    ),
    ttc: avoirs.map((avoir) => D(avoir.totalTtc)),
  };
}

export interface ChainStepRow {
  readonly id: string;
  readonly type: $Enums.SalesDocumentType;
  readonly status: $Enums.DocumentStatus;
  readonly number: string | null;
  readonly draft_ref: string | null;
  readonly issue_date: Date;
  readonly total_ttc: string;
}

/** The documents it comes from and those made from it, however many steps away. */
export async function relatedDocuments(
  tx: TenantTx,
  c: Company,
  id: string,
): Promise<ChainStepRow[]> {
  return tx.$queryRaw<ChainStepRow[]>`
    WITH RECURSIVE before AS (
      SELECT ${id}::uuid AS id
      UNION
      SELECT l.source_id FROM sales_document_links l JOIN before b ON l.target_id = b.id
       WHERE l.tenant_id = ${c.tenantId}::uuid
    ), after AS (
      SELECT ${id}::uuid AS id
      UNION
      SELECT l.target_id FROM sales_document_links l JOIN after a ON l.source_id = a.id
       WHERE l.tenant_id = ${c.tenantId}::uuid
    )
    SELECT d.id, d.type, d.status, d.number, d.draft_ref, d.issue_date, d.total_ttc::text
      FROM sales_documents d
     WHERE d.tenant_id = ${c.tenantId}::uuid AND d.dossier_id = ${c.dossierId}::uuid
       AND d.id IN (SELECT id FROM before UNION SELECT id FROM after) AND d.status <> 'DISCARDED'
     ORDER BY d.type, d.issue_date, d.created_at`;
}

/** Ids that sort by creation. PostgreSQL makes them, as for every other row. */
export async function newIds(tx: TenantTx, count: number): Promise<string[]> {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT uuidv7()::text AS id FROM generate_series(1, ${count}::int)`;
  return rows.map((row) => row.id);
}

export interface DocumentFilter {
  readonly q?: string | undefined;
  readonly type?: $Enums.SalesDocumentType | undefined;
  readonly status?: $Enums.DocumentStatus | undefined;
  readonly clientId?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
  readonly settlement?: $Enums.SettlementStatus | undefined;
  readonly fulfilment?: $Enums.FulfilmentStatus | undefined;
  readonly dueBefore?: Date | undefined;
  readonly after?: readonly [issueDate: string, id: string] | undefined;
  readonly limit: number;
}

export type SummaryRow = Prisma.SalesDocumentGetPayload<{ include: { partner: true } }>;

/** Latest first. Returns one row more than the limit when another page follows. */
export async function listDocuments(
  tx: TenantTx,
  dossierId: string,
  f: DocumentFilter,
): Promise<SummaryRow[]> {
  const day = (date: string) => new Date(`${date}T00:00:00.000Z`);
  const contains = { contains: f.q ?? '', mode: 'insensitive' as const };
  return tx.salesDocument.findMany({
    where: {
      dossierId,
      ...(f.clientId && { partnerId: f.clientId }),
      ...(f.type && { type: f.type }),
      ...(f.fulfilment && { fulfilmentStatus: f.fulfilment }),
      // Discarded drafts show up only when someone asks for them.
      status: f.status ?? { not: 'DISCARDED' },
      AND: [
        f.settlement
          ? {
              settlementStatus: f.settlement,
              status: 'VALIDATED',
              type: { in: ['FACTURE', 'AVOIR'] },
            }
          : {},
        f.dueBefore
          ? {
              dueDate: { lt: f.dueBefore },
              settlementStatus: { not: 'PAID' },
              status: 'VALIDATED',
              type: 'FACTURE',
            }
          : {},
        f.from ? { issueDate: { gte: day(f.from) } } : {},
        f.to ? { issueDate: { lte: day(f.to) } } : {},
        f.q
          ? {
              OR: [
                { number: contains },
                { draftRef: contains },
                { customerOrderRef: contains },
                { partner: { OR: [{ legalName: contains }, { legalNameAr: contains }] } },
                { partner: { code: { startsWith: f.q, mode: 'insensitive' } } },
              ],
            }
          : {},
        f.after
          ? {
              OR: [
                { issueDate: { lt: day(f.after[0]) } },
                { issueDate: day(f.after[0]), id: { lt: f.after[1] } },
              ],
            }
          : {},
      ],
    },
    orderBy: [{ issueDate: 'desc' }, { id: 'desc' }],
    take: f.limit + 1,
    include: { partner: true },
  });
}
