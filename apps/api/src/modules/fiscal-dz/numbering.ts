import type { $Enums, TenantTx } from '../../platform/database/index.js';
import { AppError, type ValidationScope } from '../../platform/kernel/index.js';
import type { FiscalDz, LegalNumber } from './contract.js';
import { fromDbDate, toDbDate, yearOf, type IsoDate } from './domain/dates.js';

/** Printed at the start of a number. A series keeps the prefix it was created with. */
const PREFIXES: Readonly<Record<$Enums.NumberedDocument, string>> = {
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

interface SeriesKey {
  readonly dossierId: string;
  readonly documentType: $Enums.NumberedDocument;
  readonly fiscalYear: number;
  readonly seriesCode: string;
}

async function openSeries(tx: TenantTx, tenantId: string, nodeId: string, key: SeriesKey) {
  await tx.numberingSeries.createMany({
    data: [{ ...key, tenantId, prefix: PREFIXES[key.documentType], ownerNodeId: nodeId }],
    skipDuplicates: true,
  });
  return tx.numberingSeries.findFirstOrThrow({ where: { ...key } });
}

/**
 * The chain is locked, so nobody else takes a number of this company meanwhile. PostgreSQL
 * refuses the commit if no document uses the number, so a rollback leaves no hole.
 */
async function take(
  tx: TenantTx,
  v: ValidationScope,
  key: SeriesKey,
  issueDate: IsoDate,
  expected?: bigint,
): Promise<LegalNumber> {
  const series = await openSeries(tx, v.tenantId, v.nodeId, key);
  if (series.ownerNodeId !== v.nodeId || series.status !== 'OPEN') {
    throw new AppError('fiscal.series_closed', { params: { series: key.seriesCode } });
  }
  const last = series.lastIssueDate && fromDbDate(series.lastIssueDate);
  if (last && last > issueDate) {
    throw new AppError('fiscal.date_regression', { params: { lastIssueDate: last } });
  }
  const next = series.lastValue + 1n;
  if (expected !== undefined && expected !== next) {
    throw new AppError('fiscal.number_not_next', {
      params: { expected: next.toString(), received: expected.toString() },
    });
  }
  const [taken] = await tx.$queryRaw<{ number_value: bigint; number: string }[]>`
    SELECT number_value, number FROM zaki_take_number(
      ${v.tenantId}::uuid, ${series.id}::uuid, ${toDbDate(issueDate)}::date)`;
  if (!taken) throw new Error('zaki_take_number returned nothing');
  return {
    seriesId: series.id,
    fiscalYear: series.fiscalYear,
    numberValue: taken.number_value,
    number: taken.number,
  };
}

export const numbering: Pick<FiscalDz, 'allocateNumber' | 'openDeviceSeries' | 'importNumber'> = {
  allocateNumber: (tx, v, { documentType, issueDate }) =>
    take(
      tx,
      v,
      {
        dossierId: v.dossierId,
        documentType,
        fiscalYear: yearOf(issueDate),
        seriesCode: 'MAIN',
      },
      issueDate,
    ),

  async openDeviceSeries(tx, ctx, { nodeId, documentType, fiscalYear, seriesCode }) {
    if (seriesCode === 'MAIN') throw new Error('A device never writes in the main series');
    const series = await openSeries(tx, ctx.tenantId, nodeId, {
      dossierId: ctx.dossierId,
      documentType,
      fiscalYear,
      seriesCode,
    });
    if (series.ownerNodeId !== nodeId) {
      throw new AppError('fiscal.series_closed', { params: { series: seriesCode } });
    }
    return { seriesId: series.id, prefix: series.prefix, lastValue: series.lastValue };
  },

  importNumber: (tx, device, { documentType, seriesCode, issueDate, numberValue }) =>
    take(
      tx,
      device,
      { dossierId: device.dossierId, documentType, fiscalYear: yearOf(issueDate), seriesCode },
      issueDate,
      numberValue,
    ),
};
