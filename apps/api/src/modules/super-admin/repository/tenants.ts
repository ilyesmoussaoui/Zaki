import { QUOTA_KEYS, type platform } from '@zaki/contracts';
import type { z } from 'zod';
import type { PlatformTx, Prisma } from '../../../platform/database/index.js';
import { AppError, encodeCursor } from '../../../platform/kernel/index.js';
import { effectiveSnapshot, latestSnapshot } from '../../entitlements/index.js';
import { fromDbDate, type IsoDate } from '../domain/calendar.js';
import { identityWarnings, normaliseIdentifier } from '../domain/identity.js';
import { actionsFrom, type TenantStatus } from '../domain/tenant-lifecycle.js';
import { usageOf } from '../rights.js';

export type TenantView = z.input<typeof platform.tenant>;
export type TenantSummary = z.input<typeof platform.tenantSummary>;
export type DossierView = z.input<typeof platform.dossier>;
export type DossierInput = z.output<typeof platform.dossierInput>;
type DossierPatch = Omit<
  z.output<typeof platform.tenants.updateDossier.body>,
  'version' | 'reason'
>;

const NO_USAGE = Object.fromEntries(QUOTA_KEYS.map((key) => [key, 0])) as TenantView['usage'];
export const LIVE = ['TRIALING', 'ACTIVE', 'PAST_DUE'] as const;

const summary = {
  preset: { select: { code: true } },
  wilaya: { select: { code: true } },
  subscriptions: { where: { status: { in: [...LIVE] } }, select: { renewsOn: true } },
  dossiers: {
    where: { isDefault: true },
    select: { legalForm: true, nif: true },
  },
  entitlementSnapshots: {
    orderBy: { version: 'desc' },
    take: 1,
    select: { version: true, quotas: true },
  },
  quotaUsages: { where: { quotaKey: 'max_users' }, select: { used: true } },
} satisfies Prisma.TenantInclude;
type SummaryRow = Prisma.TenantGetPayload<{ include: typeof summary }>;

function limitIn(quotas: Prisma.JsonValue, key: string): number | null {
  const value =
    quotas !== null && typeof quotas === 'object' && !Array.isArray(quotas) ? quotas[key] : null;
  return typeof value === 'number' ? value : null;
}

function toSummary(row: SummaryRow): TenantSummary {
  const [snapshot] = row.entitlementSnapshots;
  const [company] = row.dossiers;
  const renewsOn = row.subscriptions[0]?.renewsOn;
  return {
    id: row.id,
    slug: row.slug,
    displayName: row.displayName,
    status: row.status,
    deploymentMode: row.deploymentMode,
    preset: row.preset?.code ?? null,
    wilayaCode: row.wilaya?.code ?? null,
    entitlementsVersion: snapshot?.version ?? null,
    legalForm: company?.legalForm ?? null,
    nif: company?.nif ?? null,
    renewsOn: renewsOn ? fromDbDate(renewsOn) : null,
    users: snapshot
      ? {
          used: Number(row.quotaUsages[0]?.used ?? 0),
          limit: limitIn(snapshot.quotas, 'max_users'),
        }
      : null,
    createdAt: row.createdAt.toISOString(),
  };
}

export interface TenantFilter {
  readonly q?: string | undefined;
  readonly status?: TenantStatus | undefined;
  readonly preset?: string | undefined;
  readonly deploymentMode?: 'CLOUD' | 'HYBRID_LOCAL' | undefined;
  readonly renewsBefore?: IsoDate | undefined;
  readonly cursor?: string | undefined;
  readonly limit: number;
}

export async function listTenants(tx: PlatformTx, filter: TenantFilter) {
  const contains = (value: string) => ({ contains: value, mode: 'insensitive' as const });
  const identifier = normaliseIdentifier(filter.q ?? '');
  const rows = await tx.tenant.findMany({
    where: {
      ...(filter.status && { status: filter.status }),
      ...(filter.preset && { preset: { code: filter.preset } }),
      ...(filter.deploymentMode && { deploymentMode: filter.deploymentMode }),
      ...(filter.renewsBefore && {
        subscriptions: {
          some: {
            status: { in: [...LIVE] },
            renewsOn: { lte: new Date(`${filter.renewsBefore}T00:00:00Z`) },
          },
        },
      }),
      ...(filter.q && {
        OR: [
          { displayName: contains(filter.q) },
          { slug: contains(filter.q) },
          { dossiers: { some: { legalName: contains(filter.q) } } },
          ...(identifier
            ? [
                { dossiers: { some: { nif: { startsWith: identifier } } } },
                { dossiers: { some: { rc: contains(identifier) } } },
              ]
            : []),
        ],
      }),
      // Ids are UUIDv7, so their order is the order of creation.
      ...(filter.cursor && { id: { lt: filter.cursor } }),
    },
    orderBy: { id: 'desc' },
    take: filter.limit + 1,
    include: summary,
  });
  const page = rows.slice(0, filter.limit);
  const last = page.at(-1);
  return {
    items: page.map(toSummary),
    nextCursor: last && rows.length > filter.limit ? encodeCursor(last.id) : null,
  };
}

const withWilaya = { wilaya: { select: { code: true } } } satisfies Prisma.DossierInclude;
type DossierRow = Prisma.DossierGetPayload<{ include: typeof withWilaya }>;

/** NIFs that another customer also uses: a duplicate, or an accountant's client. */
async function sharedNifs(tx: PlatformTx, tenantId: string, nifs: string[]) {
  const rows = await tx.dossier.findMany({
    where: { nif: { in: nifs }, tenantId: { not: tenantId }, archivedAt: null },
    select: { nif: true },
  });
  return new Set(rows.map((r) => r.nif));
}

function toDossier(row: DossierRow, shared: ReadonlySet<string>): DossierView {
  return {
    id: row.id,
    code: row.code,
    legalName: row.legalName,
    legalNameAr: row.legalNameAr,
    legalForm: row.legalForm,
    taxRegime: row.taxRegime,
    rc: row.rc,
    nif: row.nif,
    nis: row.nis,
    ai: row.ai,
    activityLabel: row.activityLabel,
    shareCapital: row.shareCapital?.toFixed(4) ?? null,
    address: row.address,
    addressAr: row.addressAr,
    wilayaCode: row.wilaya.code,
    phone: row.phone,
    email: row.email,
    taxOffice: row.taxOffice,
    isDefault: row.isDefault,
    archivedAt: row.archivedAt?.toISOString() ?? null,
    warnings: [
      ...identityWarnings(row),
      ...(shared.has(row.nif)
        ? [{ field: 'nif' as const, code: 'nif_used_by_other_tenant' as const }]
        : []),
    ],
    version: row.version,
  };
}

export async function readTenant(tx: PlatformTx, id: string, now: Date): Promise<TenantView> {
  const row = await tx.tenant.findUnique({ where: { id }, include: summary });
  if (!row) throw new AppError('resource.not_found');
  const dossiers = await tx.dossier.findMany({
    where: { tenantId: id },
    include: withWilaya,
    orderBy: [{ isDefault: 'desc' }, { code: 'asc' }],
  });
  const latest = await latestSnapshot(tx, id);
  const nodes = await tx.syncNode.findMany({ where: { tenantId: id }, orderBy: { code: 'asc' } });
  const shared = await sharedNifs(
    tx,
    id,
    dossiers.map((d) => d.nif),
  );
  return {
    ...toSummary(row),
    contactName: row.contactName,
    contactPhone: row.contactPhone,
    contactEmail: row.contactEmail,
    defaultLocale: row.defaultLocale,
    trialEndsAt: row.trialEndsAt?.toISOString() ?? null,
    suspensionReason: row.suspensionReason,
    internalNotes: row.internalNotes,
    dossiers: dossiers.map((d) => toDossier(d, shared)),
    usage: latest ? await usageOf(tx, effectiveSnapshot(latest.snapshot, now), now) : NO_USAGE,
    nodes: nodes.map((node) => ({
      id: node.id,
      kind: node.kind,
      status: node.status,
      code: node.code,
      name: node.name,
      fingerprint: node.fingerprintHash,
      lastSeenAt: node.lastSeenAt?.toISOString() ?? null,
    })),
    actions: actionsFrom(row.status),
    version: row.version,
  };
}

export async function readDossier(tx: PlatformTx, tenantId: string, id: string) {
  const row = await tx.dossier.findUnique({
    where: { tenantId_id: { tenantId, id } },
    include: withWilaya,
  });
  if (!row) throw new AppError('resource.not_found');
  return toDossier(row, await sharedNifs(tx, tenantId, [row.nif]));
}

/**
 * Locks the customer for the rest of the transaction. Everything that changes a customer goes
 * through here, so two administrators never work on the same one at the same moment.
 */
export async function lockTenant(tx: PlatformTx, id: string, expectedVersion?: number) {
  await tx.$queryRaw`SELECT 1 FROM tenants WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
  const row = await tx.tenant.findUnique({ where: { id }, include: { preset: true } });
  if (!row) throw new AppError('resource.not_found');
  if (expectedVersion !== undefined && row.version !== expectedVersion)
    throw new AppError('resource.version_conflict');
  return row;
}
export type LockedTenant = Awaited<ReturnType<typeof lockTenant>>;

export async function updateTenant(
  tx: PlatformTx,
  id: string,
  data: Prisma.TenantUncheckedUpdateInput,
) {
  await tx.tenant.update({ where: { id }, data: { ...data, version: { increment: 1 } } });
}

export async function wilayaId(tx: PlatformTx, code: string, path = 'wilayaCode'): Promise<string> {
  const row = await tx.wilaya.findUnique({ where: { code }, select: { id: true } });
  if (!row) throw new AppError('request.invalid', { fields: [{ path, code: 'unknown_wilaya' }] });
  return row.id;
}

export async function presetId(tx: PlatformTx, code: string): Promise<string> {
  const row = await tx.preset.findUnique({ where: { code } });
  if (!row?.isActive)
    throw new AppError('request.invalid', { fields: [{ path: 'preset', code: 'unknown_preset' }] });
  return row.id;
}

/** Column values for the fields given. The others stay out, so an update leaves them alone. */
export async function dossierColumns(tx: PlatformTx, input: Partial<DossierInput> | DossierPatch) {
  const { wilayaCode, rc, nif, nis, ai, ...rest } = input as Partial<DossierInput>;
  const identity = Object.fromEntries(
    Object.entries({ rc, nif, nis, ai })
      .filter((entry): entry is [string, string] => entry[1] !== undefined)
      .map(([field, value]) => {
        const text = normaliseIdentifier(value);
        if (text === '')
          throw new AppError('request.invalid', { fields: [{ path: field, code: 'empty' }] });
        return [field, text];
      }),
  );
  return {
    ...Object.fromEntries(Object.entries(rest).filter(([, value]) => value !== undefined)),
    ...identity,
    ...(wilayaCode !== undefined && { wilayaId: await wilayaId(tx, wilayaCode) }),
  };
}

export async function assertDossierFree(
  tx: PlatformTx,
  tenantId: string,
  wanted: { code?: string | undefined; nif?: string | undefined; exceptId?: string },
) {
  const other = { tenantId, ...(wanted.exceptId && { id: { not: wanted.exceptId } }) };
  for (const field of ['code', 'nif'] as const) {
    const value = wanted[field];
    if (value && (await tx.dossier.findFirst({ where: { ...other, [field]: value } })))
      throw new AppError('resource.already_exists', { params: { field } });
  }
}
