import { Prisma, type $Enums, type TenantTx } from '../../platform/database/index.js';
import { AppError, type DossierContext } from '../../platform/kernel/index.js';
import { dateColumn, notFound } from '../catalog-colisage/index.js';

const fileParts = {
  partner: true,
  importInvoices: {
    orderBy: { id: 'asc' },
    include: {
      purchaseDocument: { select: { number: true } },
      importInvoiceLines: {
        orderBy: { lineNo: 'asc' },
        include: { product: { include: { baseUnit: true } }, packaging: true },
      },
    },
  },
  importChargeDocuments: {
    orderBy: { id: 'asc' },
    include: {
      partner: true,
      purchaseDocument: { select: { number: true } },
      importCharges: { orderBy: { lineNo: 'asc' } },
      importChargeTaxes: { orderBy: { tvaCode: 'asc' } },
    },
  },
  importCostings: { orderBy: { id: 'asc' }, include: { user: true } },
} satisfies Prisma.ImportFileInclude;
export type FileRow = Prisma.ImportFileGetPayload<{ include: typeof fileParts }>;
export type InvoiceRow = FileRow['importInvoices'][number];
export type LineRow = InvoiceRow['importInvoiceLines'][number];
export type ChargeDocumentRow = FileRow['importChargeDocuments'][number];
export type ChargeRow = ChargeDocumentRow['importCharges'][number];

const summaryParts = {
  partner: { select: { legalName: true } },
  importInvoices: { select: { amountForeign: true, amountDzd: true } },
  importChargeDocuments: {
    where: { status: { not: 'CANCELLED' } },
    select: {
      status: true,
      importCharges: { where: { isCapitalised: true }, select: { amountDzd: true } },
    },
  },
} satisfies Prisma.ImportFileInclude;
export type SummaryRow = Prisma.ImportFileGetPayload<{ include: typeof summaryParts }>;

export async function readFile(tx: TenantTx, dossierId: string, id: string): Promise<FileRow> {
  const row = await tx.importFile.findFirst({ where: { id, dossierId }, include: fileParts });
  if (!row) throw notFound();
  return row;
}

/** Holds the file, so two people never change its costs at the same time. */
export async function lockFile(
  tx: TenantTx,
  at: DossierContext,
  id: string,
  version: number,
): Promise<FileRow> {
  const [locked] = await tx.$queryRaw<{ version: number }[]>`
    SELECT version FROM import_files
     WHERE tenant_id = ${at.tenantId}::uuid AND dossier_id = ${at.dossierId}::uuid AND id = ${id}::uuid
       FOR NO KEY UPDATE`;
  if (!locked) throw notFound();
  if (locked.version !== version) throw new AppError('resource.version_conflict');
  return readFile(tx, at.dossierId, id);
}

export const listFiles = (
  tx: TenantTx,
  where: Prisma.ImportFileWhereInput,
  take: number,
): Promise<SummaryRow[]> =>
  tx.importFile.findMany({ where, include: summaryParts, orderBy: { id: 'desc' }, take });

/** `IMP-2026-0001`: our own reference, not a legal number, so a cancelled file may leave a gap. */
export async function nextNumber(tx: TenantTx, at: DossierContext): Promise<string> {
  const prefix = `IMP-${at.fiscalDate.slice(0, 4)}-`;
  await tx.$executeRaw`
    SELECT pg_advisory_xact_lock(hashtextextended(${`import-file:${at.dossierId}`}, 0))`;
  const [row] = await tx.$queryRaw<{ next: string }[]>`
    SELECT (coalesce(max(substring(number FROM ${prefix.length + 1}::int)::int), 0) + 1)::text AS next
      FROM import_files
     WHERE tenant_id = ${at.tenantId}::uuid AND dossier_id = ${at.dossierId}::uuid
       AND number LIKE ${`${prefix}%`}`;
  return prefix + (row?.next ?? '1').padStart(4, '0');
}

/** Kept to propose a rate the next time. The last one of a day wins. */
export async function rememberRate(
  tx: TenantTx,
  at: DossierContext,
  seen: {
    readonly currencyCode: string;
    readonly date: string;
    readonly rate: string;
    readonly source: RateSource;
  },
): Promise<void> {
  if (seen.currencyCode === 'DZD') return;
  const { rate } = seen;
  const key = {
    currencyCode: seen.currencyCode,
    rateDate: dateColumn(seen.date),
    source: seen.source,
  };
  await tx.exchangeRate.createMany({
    data: [{ tenantId: at.tenantId, ...key, rate }],
    skipDuplicates: true,
  });
  await tx.exchangeRate.updateMany({ where: key, data: { rate } });
}
export type RateSource = 'INVOICE' | 'CUSTOMS';

export const latestRates = (tx: TenantTx, tenantId: string) =>
  tx.$queryRaw<{ code: string; source: string; date: string; rate: string }[]>`
    SELECT DISTINCT ON (currency_code, source)
           currency_code AS code, source, rate_date::text AS date, rate::text AS rate
      FROM exchange_rates
     WHERE tenant_id = ${tenantId}::uuid
     ORDER BY currency_code, source, rate_date DESC`;

export const isOwnSupplier = async (tx: TenantTx, id: string): Promise<boolean> =>
  (await tx.partner.count({ where: { id, isSupplier: true, archivedAt: null } })) === 1;

export const isOpenWarehouse = async (
  tx: TenantTx,
  at: DossierContext,
  id: string,
): Promise<boolean> =>
  (await tx.warehouse.count({
    where: {
      id,
      dossierId: at.dossierId,
      archivedAt: null,
      kind: { in: ['DEPOT', 'STORE', 'QUARANTINE'] },
    },
  })) === 1;

export const setStatus = (
  tx: TenantTx,
  id: string,
  data: Prisma.ImportFileUpdateManyMutationInput & { status?: $Enums.ImportFileStatus },
) => tx.importFile.updateMany({ where: { id }, data: { ...data, version: { increment: 1 } } });
