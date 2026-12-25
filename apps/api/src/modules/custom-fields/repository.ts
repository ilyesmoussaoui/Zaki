import type { CustomField, Paper, TemplateKind } from '@zaki/contracts';
import { z } from 'zod';
import { Prisma, type TenantTx } from '../../platform/database/index.js';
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

type Entity = CustomField['entity'];
const ENTITIES = ['PRODUCT', 'PARTNER', 'SALES_DOCUMENT'] as const;
const options = z.array(z.object({ value: z.string(), labelFr: z.string(), labelAr: z.string() }));
const rules = z.object({
  min: z.string().nullable(),
  max: z.string().nullable(),
  maxLength: z.number().nullable(),
});
const defaultValue = z.union([z.string(), z.boolean(), z.array(z.string()), z.null()]);

type Row = Awaited<ReturnType<TenantTx['customFieldDefinition']['findMany']>>[number];
const toField = (row: Row): CustomField => ({
  id: row.id,
  entity: row.entity as Entity,
  key: row.key,
  type: row.type,
  labelFr: row.labelFr,
  labelAr: row.labelAr,
  options: options.parse(row.options ?? []),
  rules: rules.parse(row.validation ?? { min: null, max: null, maxLength: null }),
  defaultValue: defaultValue.parse(row.defaultValue ?? null),
  isRequired: row.isRequired,
  showInList: row.showInList,
  showOnPrint: row.showOnPrint,
  isArchived: row.archivedAt !== null,
  version: row.version,
});

/** In the order of the forms, retired ones last. */
export async function listFields(
  tx: TenantTx,
  tenantId: string,
  { entity, withArchived = false }: { entity?: Entity | undefined; withArchived?: boolean },
): Promise<CustomField[]> {
  const rows = await tx.customFieldDefinition.findMany({
    where: {
      tenantId,
      entity: entity ?? { in: [...ENTITIES] },
      ...(withArchived ? {} : { archivedAt: null }),
    },
    orderBy: [{ entity: 'asc' }, { position: 'asc' }, { id: 'asc' }],
  });
  const fields = rows.map(toField);
  return [...fields.filter((f) => !f.isArchived), ...fields.filter((f) => f.isArchived)];
}
export const activeFields = (tx: TenantTx, tenantId: string, entity: Entity) =>
  listFields(tx, tenantId, { entity });

export async function readField(tx: TenantTx, tenantId: string, id: string): Promise<CustomField> {
  const row = await tx.customFieldDefinition.findFirst({
    where: { tenantId, id, entity: { in: [...ENTITIES] } },
  });
  if (!row) throw new AppError('resource.not_found');
  return toField(row);
}

/** Keys, order and the number of fields are decided one request at a time. */
export const lockFields = (tx: TenantTx, tenantId: string, entity: Entity) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`zaki-custom-fields:${tenantId}:${entity}`}, 0))`;

type Settings = Omit<CustomField, 'id' | 'version' | 'isArchived'>;
const columns = (field: Settings) => ({
  labelFr: field.labelFr,
  labelAr: field.labelAr,
  options: field.options,
  validation: field.rules,
  defaultValue: field.defaultValue ?? Prisma.DbNull,
  isRequired: field.isRequired,
  showInList: field.showInList,
  showOnPrint: field.showOnPrint,
});

export async function insertField(tx: TenantTx, tenantId: string, field: Settings) {
  const { _max } = await tx.customFieldDefinition.aggregate({
    where: { tenantId, entity: field.entity },
    _max: { position: true },
  });
  const row = await tx.customFieldDefinition.create({
    data: {
      tenantId,
      entity: field.entity,
      key: field.key,
      type: field.type,
      position: (_max.position ?? -1) + 1,
      ...columns(field),
    },
  });
  return row.id;
}

/** Call it under `lockFields`, after comparing the version. */
export const updateField = (tx: TenantTx, tenantId: string, field: CustomField, now: Date) =>
  tx.customFieldDefinition.updateMany({
    where: { tenantId, id: field.id },
    data: {
      ...columns(field),
      archivedAt: field.isArchived ? now : null,
      version: { increment: 1 },
    },
  });
