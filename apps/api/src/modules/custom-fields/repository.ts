import type { Paper, TemplateKind } from '@zaki/contracts';
import type { TenantTx } from '../../platform/database/index.js';
import { AppError, type DossierContext } from '../../platform/kernel/index.js';

type Scope = Pick<DossierContext, 'tenantId' | 'dossierId'>;

/** The company's own templates and the shared ones. */
const visible = ({ tenantId, dossierId }: Scope) => ({
  tenantId,
  archivedAt: null,
  OR: [{ scopeDossierId: dossierId }, { scopeDossierId: null }],
});
const latest = { orderBy: { versionNo: 'desc' }, take: 1 } as const;

/** `PAYSLIP` exists in the database for payroll, which has its own layout. */
const TEMPLATES = { kind: { not: 'PAYSLIP' } } as const;

export const listTemplates = (tx: TenantTx, scope: Scope) =>
  tx.printTemplate.findMany({
    where: { ...visible(scope), ...TEMPLATES },
    include: { printTemplateVersions: { ...latest, select: { versionNo: true } } },
    orderBy: [{ kind: 'asc' }, { paper: 'asc' }, { name: 'asc' }],
  });

export async function readTemplate(tx: TenantTx, scope: Scope, id: string) {
  const row = await tx.printTemplate.findFirst({
    where: { ...visible(scope), ...TEMPLATES, id },
    include: { printTemplateVersions: latest },
  });
  const published = row?.printTemplateVersions[0];
  if (!row || !published) throw new AppError('resource.not_found');
  return { row, published };
}

/** One default for each kind, paper and scope. The lock keeps two requests from leaving two. */
export async function clearDefault(
  tx: TenantTx,
  of: { tenantId: string; scopeDossierId: string | null; kind: TemplateKind; paper: Paper },
) {
  const key = `zaki-print-default:${of.tenantId}:${of.scopeDossierId ?? ''}:${of.kind}:${of.paper}`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
  await tx.printTemplate.updateMany({
    where: { ...of, isDefault: true },
    data: { isDefault: false, version: { increment: 1 } },
  });
}

/** The company's default wins over the shared one. */
export async function defaultVersion(
  tx: TenantTx,
  scope: Scope,
  wanted: { kind: TemplateKind; paper: Paper },
) {
  const rows = await tx.printTemplate.findMany({
    where: { ...visible(scope), ...wanted, isDefault: true },
    include: { printTemplateVersions: latest },
  });
  const chosen = rows.find((row) => row.scopeDossierId !== null) ?? rows[0];
  return chosen?.printTemplateVersions[0] ?? null;
}

const PAPER_CHANNELS = ['PRINTER', 'THERMAL'];

export const countSalesPrints = (tx: TenantTx, scope: Scope, documentId: string) =>
  tx.documentPrint.count({
    where: {
      tenantId: scope.tenantId,
      dossierId: scope.dossierId,
      documentId,
      channel: { in: PAPER_CHANNELS },
    },
  });

/** The layout of the first print, on the same sort of paper. */
export const firstSalesPrint = (
  tx: TenantTx,
  scope: Scope,
  documentId: string,
  channel: 'PRINTER' | 'THERMAL',
) =>
  tx.documentPrint.findFirst({
    where: { tenantId: scope.tenantId, dossierId: scope.dossierId, documentId, channel },
    orderBy: [{ printedAt: 'asc' }, { id: 'asc' }],
    include: { templateVersion: { include: { template: { select: { paper: true } } } } },
  });

const PRINTED = 'printing.document.printed';
const EXPORTED = 'printing.document.exported';
export const printAction = (isPaper: boolean) => (isPaper ? PRINTED : EXPORTED);

/** Documents without a table of prints are counted from the journal, which nobody can edit. */
export const countOtherPrints = (
  tx: TenantTx,
  tenantId: string,
  entityType: string,
  entityId: string,
) => tx.auditLog.count({ where: { tenantId, entityType, entityId, action: PRINTED } });

export const lockPrints = (tx: TenantTx, id: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`zaki-print:${id}`}, 0))`;

export const printedDefinitions = (tx: TenantTx, tenantId: string) =>
  tx.customFieldDefinition.findMany({
    where: { tenantId, entity: 'SALES_DOCUMENT', showOnPrint: true, archivedAt: null },
    orderBy: [{ position: 'asc' }, { key: 'asc' }],
  });
