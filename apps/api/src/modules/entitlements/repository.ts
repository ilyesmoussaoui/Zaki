import {
  FLAG_KEYS,
  MODULE_KEYS,
  QUOTA_KEYS,
  storedFeatures,
  storedSchedule,
  type FlagKey,
  type ModuleKey,
  type QuotaKey,
} from '@zaki/contracts';
import { AppError } from '../../platform/kernel/index.js';
import { Prisma, type PlatformTx, type TenantTx } from '../../platform/database/index.js';
import type { PresetLayer, ResolutionInputs } from './domain/resolve.js';
import {
  contentHash,
  fromStored,
  fromStoredSchedule,
  toStored,
  toStoredSchedule,
  type PublishedSnapshot,
} from './domain/snapshot.js';

/** Changes to one tenant's rights happen one after another. */
export async function lockTenant(tx: PlatformTx, tenantId: string): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`entitlements:${tenantId}`}, 0))`;
}

/** Everything `resolve` needs, as it is stored now. */
export async function loadResolutionInputs(
  tx: PlatformTx,
  tenantId: string,
): Promise<ResolutionInputs> {
  const tenant = await tx.tenant.findUnique({
    where: { id: tenantId },
    select: { status: true, presetId: true },
  });
  if (!tenant) throw new AppError('resource.not_found');
  // One after another: a transaction has a single connection.
  const presets = await tx.preset.findMany({
    include: { presetModules: true, presetFlags: true, presetQuotas: true },
  });
  const modules = await tx.tenantModuleOverride.findMany({ where: { tenantId } });
  const flags = await tx.tenantFlagOverride.findMany({ where: { tenantId } });
  const quotas = await tx.tenantQuotaOverride.findMany({ where: { tenantId } });

  const byId = new Map(presets.map((preset) => [preset.id, preset]));
  const chain: PresetLayer[] = [];
  const seen = new Set<string>();
  for (let id = tenant.presetId; id !== null;) {
    const preset = byId.get(id);
    if (!preset || seen.has(id)) throw new Error(`The parents of preset ${id} form a loop`);
    seen.add(id);
    chain.unshift({
      code: preset.code,
      modules: known(MODULE_KEYS, preset.presetModules, (row) => [row.moduleKey, row.enabled]),
      flags: known(FLAG_KEYS, preset.presetFlags, (row) => [row.flagKey, row.enabled]),
      quotas: known(QUOTA_KEYS, preset.presetQuotas, (row) => [
        row.quotaKey,
        limit(row.limitValue),
      ]),
    });
    id = preset.parentId;
  }

  return {
    status: tenant.status,
    presets: chain,
    modules: known(MODULE_KEYS, modules, (row) => [row.moduleKey, pick(row)]),
    flags: known(FLAG_KEYS, flags, (row) => [row.flagKey, pick(row)]),
    quotas: known(QUOTA_KEYS, quotas, (row) => [
      row.quotaKey,
      { limit: limit(row.limitValue), expiresAt: row.expiresAt },
    ]),
  };
}

const pick = (row: { state: 'INHERIT' | 'ON' | 'OFF'; expiresAt: Date | null }) => ({
  state: row.state,
  expiresAt: row.expiresAt,
});

/** Rows whose key this release does not know are skipped. */
function known<K extends ModuleKey | FlagKey | QuotaKey, Row, V>(
  keys: readonly K[],
  rows: readonly Row[],
  entry: (row: Row) => readonly [string, V],
): Partial<Record<K, V>> {
  const found = new Map(rows.map(entry));
  return Object.fromEntries(
    keys.flatMap((key) => {
      const value = found.get(key);
      return value === undefined ? [] : [[key, value]];
    }),
  ) as Partial<Record<K, V>>;
}

/** Limits are counts far below 2^53, and the column has a CHECK against negative values. */
const limit = (value: bigint | null): number | null => (value === null ? null : Number(value));

export interface SnapshotRow {
  readonly id: string;
  readonly contentHash: string;
  readonly snapshot: PublishedSnapshot;
}

export async function latestSnapshot(
  tx: PlatformTx | TenantTx,
  tenantId: string,
): Promise<SnapshotRow | null> {
  const row = await tx.entitlementSnapshot.findFirst({
    where: { tenantId },
    orderBy: { version: 'desc' },
  });
  return row && toSnapshotRow(row);
}

export async function snapshotByVersion(
  tx: PlatformTx,
  tenantId: string,
  version: number,
): Promise<SnapshotRow | null> {
  const row = await tx.entitlementSnapshot.findUnique({
    where: { tenantId_version: { tenantId, version } },
  });
  return row && toSnapshotRow(row);
}

type StoredRow = Prisma.EntitlementSnapshotGetPayload<object>;

function toSnapshotRow(row: StoredRow): SnapshotRow {
  const features = storedFeatures.parse({
    modules: row.modules,
    flags: row.flags,
    quotas: row.quotas,
  });
  return {
    id: row.id,
    contentHash: row.contentHash,
    snapshot: {
      tenantId: row.tenantId,
      version: row.version,
      lifecycle: row.lifecycle,
      preset: row.presetCode,
      ...fromStored(features),
      schedule: fromStoredSchedule(storedSchedule.parse(row.schedule)),
      resolvedAt: row.createdAt,
    },
  };
}

export async function insertSnapshot(
  tx: PlatformTx,
  snapshot: PublishedSnapshot,
  reason: string | null,
): Promise<SnapshotRow> {
  const row = await tx.entitlementSnapshot.create({
    data: {
      tenantId: snapshot.tenantId,
      version: snapshot.version,
      lifecycle: snapshot.lifecycle,
      presetCode: snapshot.preset,
      ...toStored(snapshot),
      schedule: toStoredSchedule(snapshot.schedule),
      contentHash: contentHash(snapshot),
      reason,
      createdAt: snapshot.resolvedAt,
    },
  });
  return toSnapshotRow(row);
}

/** Tenants with a trial that ended after their latest snapshot was made. */
export async function tenantsWithEndedTrials(tx: PlatformTx, now: Date): Promise<string[]> {
  const rows = await tx.$queryRaw<{ tenant_id: string }[]>`
    SELECT DISTINCT o.tenant_id
      FROM (SELECT tenant_id, expires_at FROM tenant_module_overrides
            UNION ALL SELECT tenant_id, expires_at FROM tenant_flag_overrides
            UNION ALL SELECT tenant_id, expires_at FROM tenant_quota_overrides) o
     WHERE o.expires_at <= ${now}
       AND o.expires_at > (SELECT max(s.created_at) FROM entitlement_snapshots s
                            WHERE s.tenant_id = o.tenant_id)
     ORDER BY o.tenant_id`;
  return rows.map((row) => row.tenant_id);
}

// Licences ----------------------------------------------------------------------------

const NEWEST_FIRST = [{ issuedAt: 'desc' }, { id: 'desc' }] as const;

/** Tokens stored for a tenant, newest first. The tenant role cannot read revocations. */
export async function storedTokens(tx: TenantTx, tenantId: string, take: number) {
  const rows = await tx.license.findMany({
    where: { tenantId },
    orderBy: [...NEWEST_FIRST],
    take,
    select: { token: true },
  });
  return rows.map((row) => row.token);
}

export interface LicenseRow {
  readonly id: string;
  readonly tenantId: string;
  readonly token: string;
  readonly revoked: boolean;
}

export async function findLicense(tx: PlatformTx, id: string): Promise<LicenseRow | null> {
  const row = await tx.license.findUnique({ where: { id }, include: { licenseRevocation: true } });
  return row && { ...row, revoked: row.licenseRevocation !== null };
}

/** All licences of a tenant, newest first. Refreshes reuse a licence, so the list stays short. */
export async function licensesOf(tx: PlatformTx, tenantId: string): Promise<LicenseRow[]> {
  const rows = await tx.license.findMany({
    where: { tenantId },
    orderBy: [...NEWEST_FIRST],
    include: { licenseRevocation: true },
  });
  return rows.map((row) => ({ ...row, revoked: row.licenseRevocation !== null }));
}

export async function findLocalServer(tx: PlatformTx, tenantId: string, nodeId: string) {
  return tx.syncNode.findUnique({
    where: { tenantId_id: { tenantId, id: nodeId } },
    select: { kind: true, status: true, publicKey: true },
  });
}

export async function insertRevocation(
  tx: PlatformTx,
  revocation: { licenseId: string; revokedById: string; reason: string; createdAt: Date },
): Promise<void> {
  await tx.licenseRevocation.create({ data: revocation });
}

export async function insertLicense(
  tx: PlatformTx,
  license: {
    tenantId: string;
    snapshotId: string;
    keyId: string;
    publicKeyPem: string;
    serial: string;
    token: string;
    tokenHash: string;
    issuedAt: Date;
    expiresAt: Date;
    graceDays: number;
    issuedById: string | null;
  },
): Promise<{ id: string }> {
  const { keyId, publicKeyPem, ...data } = license;
  const key = await tx.licenseSigningKey.upsert({
    where: { keyId },
    create: { keyId, publicKeyPem, activeFrom: license.issuedAt },
    update: {},
  });
  return tx.license.create({ data: { ...data, signingKeyId: key.id }, select: { id: true } });
}
