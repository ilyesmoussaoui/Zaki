import type { Prisma, TenantTx } from '../../platform/database/index.js';
import { AppError } from '../../platform/kernel/index.js';
import { fromDbDate, toDbDate, yearOf, type IsoDate } from './domain/dates.js';
import type { DossierScope } from './ports.js';
import { dossierNode } from './repository.js';

export type NumberedDocument = Prisma.NumberingSeriesUncheckedCreateInput['documentType'];

/** Printed at the start of a number. A series keeps the prefix it was created with. */
const PREFIXES: Readonly<Record<NumberedDocument, string>> = {
  DEVIS: 'DEV',
  BC: 'BC',
  BL: 'BL',
  FACTURE: 'FAC',
  AVOIR: 'AV',
  BON_COMMANDE: 'BCF',
  BON_RECEPTION: 'BR',
  FACTURE_FOURNISSEUR: 'FF',
  AVOIR_FOURNISSEUR: 'AVF',
  PAYMENT_RECEIPT: 'REC',
  PAYMENT_OUT: 'DEC',
  STOCK_OPERATION: 'MS',
  STOCK_TRANSFER: 'BT',
  INVENTORY_COUNT: 'INV',
};

export interface LegalNumber {
  readonly seriesId: string;
  readonly fiscalYear: number;
  readonly numberValue: bigint;
  /** `FAC-2027-000001` */
  readonly number: string;
}

/**
 * Takes the next number, in the transaction that validates the document. The series row stays
 * locked until commit, and PostgreSQL refuses the commit if no document uses the number, so a
 * rollback leaves no gap. Call it as late as possible: it makes other validations wait.
 */
export async function allocateNumber(
  tx: TenantTx,
  scope: DossierScope,
  request: {
    readonly documentType: NumberedDocument;
    readonly issueDate: IsoDate;
    /** A van writes to the series named after its own code. */
    readonly seriesCode?: string;
  },
): Promise<LegalNumber> {
  const { documentType, issueDate, seriesCode = 'MAIN' } = request;
  const { tenantId } = scope;
  const { dossierId, nodeId } = await dossierNode(tx, scope);
  const key = { dossierId, documentType, fiscalYear: yearOf(issueDate), seriesCode };
  await tx.numberingSeries.createMany({
    data: [{ ...key, tenantId, prefix: PREFIXES[documentType], ownerNodeId: nodeId }],
    skipDuplicates: true,
  });
  const found = await tx.numberingSeries.findFirstOrThrow({ where: key, select: { id: true } });
  // Locked before it is read, so the checks see what the previous document left.
  await tx.$queryRaw`SELECT id::text FROM numbering_series
    WHERE tenant_id = ${tenantId}::uuid AND id = ${found.id}::uuid FOR NO KEY UPDATE`;
  const series = await tx.numberingSeries.findFirstOrThrow({ where: { id: found.id } });
  if (series.ownerNodeId !== nodeId || series.status !== 'OPEN') {
    throw new AppError('fiscal.series_closed', { params: { series: seriesCode } });
  }
  if (series.lastIssueDate && fromDbDate(series.lastIssueDate) > issueDate) {
    throw new AppError('fiscal.date_regression', {
      params: { lastIssueDate: fromDbDate(series.lastIssueDate) },
    });
  }
  const [taken] = await tx.$queryRaw<{ number_value: bigint; number: string }[]>`
    SELECT number_value, number FROM zaki_take_number(
      ${tenantId}::uuid, ${series.id}::uuid, ${toDbDate(issueDate)}::date)`;
  if (!taken) throw new Error('zaki_take_number returned nothing');
  return {
    seriesId: series.id,
    fiscalYear: series.fiscalYear,
    numberValue: taken.number_value,
    number: taken.number,
  };
}
