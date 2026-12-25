import { QUOTA_KEYS, QUOTAS, type EntitlementSnapshot, type QuotaKey } from '@zaki/contracts';
import type { PlatformTx, TenantTx } from '../../../platform/database/index.js';
import { AppError } from '../../../platform/kernel/index.js';
import type { QuotaCount } from '../ports.js';

type Tx = TenantTx | PlatformTx;

export interface QuotaRequest {
  readonly snapshot: EntitlementSnapshot;
  readonly key: QuotaKey;
  /** Items to add, 1 by default. For `storage_mb`, bytes. */
  readonly amount?: number;
  /** Today in Africa/Algiers, `YYYY-MM-DD`: a monthly quota restarts at midnight there. */
  readonly fiscalDate: string;
}

export interface QuotaUse {
  readonly key: QuotaKey;
  /** In the unit of the limit. */
  readonly used: number;
  readonly limit: number | null;
  /** 80 % or more of the limit. */
  readonly isNear: boolean;
}

/** Files are far smaller than a megabyte, so storage is counted in bytes. */
const UNITS_PER_LIMIT: Readonly<Partial<Record<QuotaKey, number>>> = { storage_mb: 1_048_576 };

/**
 * Takes a slot, in the transaction that creates the item. The counter row stays locked until the
 * commit, so two simultaneous requests cannot both take the last slot, and a rollback gives it back.
 *
 * Lock order: call it before locking any number series, stock or balance.
 */
export async function consumeQuota(tx: Tx, request: QuotaRequest): Promise<QuotaUse> {
  const limit = scaledLimit(request.snapshot, request.key);
  const added = await add(tx, request, limit);
  if (added !== null) return use(request, added);
  const used = await read(tx, request);
  throw new AppError('quota.exceeded', {
    params: {
      quota: request.key,
      limit: request.snapshot.quotas[request.key],
      used: toLimitUnit(request.key, used),
    },
  });
}

/**
 * Counts an item that must never be refused, such as an invoice received from a van. The next
 * ordinary creation is refused if this passes the limit.
 */
export async function recordQuota(tx: Tx, request: QuotaRequest): Promise<QuotaUse> {
  const added = await add(tx, request, null);
  if (added === null) throw new Error('An unlimited count cannot be refused');
  return use(request, added);
}

/** Gives slots back when an item is deactivated. A month's invoices are never given back. */
export async function releaseQuota(tx: Tx, request: QuotaRequest): Promise<void> {
  if (QUOTAS[request.key].monthly) throw new Error(`${request.key} cannot be released`);
  const amount = checkedAmount(request);
  await tx.$executeRaw`
    UPDATE quota_usages SET used = greatest(used - ${amount}, 0), updated_at = now()
     WHERE tenant_id = ${request.snapshot.tenantId}::uuid AND quota_key = ${request.key}
       AND period = ${periodOf(request)}`;
}

/**
 * Sets a counter to what really exists. The row is locked first and counted second: a creation
 * under way has either committed and is counted, or waits and then adds itself.
 */
export async function reconcileQuota(
  tx: Tx,
  request: Omit<QuotaRequest, 'amount'>,
  count: QuotaCount,
): Promise<{ readonly before: number; readonly after: number }> {
  await recordQuota(tx, { ...request, amount: 0 });
  const before = await read(tx, request);
  const after = checkedAmount({ ...request, amount: await count() });
  await tx.$executeRaw`
    UPDATE quota_usages SET used = ${after}, updated_at = now()
     WHERE tenant_id = ${request.snapshot.tenantId}::uuid AND quota_key = ${request.key}
       AND period = ${periodOf(request)}`;
  return { before: Number(before), after: Number(after) };
}

/** Every quota with its use, for the usage screen and the 80 % warning. */
export async function quotaUsage(
  tx: Tx,
  { snapshot, fiscalDate }: Pick<QuotaRequest, 'snapshot' | 'fiscalDate'>,
): Promise<QuotaUse[]> {
  const rows = await tx.quotaUsage.findMany({
    where: { tenantId: snapshot.tenantId, period: { in: ['ALL', fiscalDate.slice(0, 7)] } },
    select: { quotaKey: true, used: true },
  });
  const used = new Map(rows.map((row) => [row.quotaKey, row.used]));
  return QUOTA_KEYS.map((key) => use({ snapshot, key }, used.get(key) ?? 0n));
}

/** Adds in one statement. Returns the new total, or null when it would pass the limit. */
async function add(tx: Tx, request: QuotaRequest, limit: bigint | null): Promise<bigint | null> {
  const amount = checkedAmount(request);
  // The WHERE clause below protects an existing row; a first row has no old value to test.
  if (limit !== null && amount > limit) return null;
  const rows = await tx.$queryRaw<{ used: bigint }[]>`
    INSERT INTO quota_usages AS q (id, tenant_id, quota_key, period, used)
    VALUES (uuidv7(), ${request.snapshot.tenantId}::uuid, ${request.key}, ${periodOf(request)}, ${amount})
    ON CONFLICT (tenant_id, quota_key, period) DO UPDATE
       SET used = q.used + excluded.used, updated_at = now()
     WHERE ${limit}::bigint IS NULL OR q.used + excluded.used <= ${limit}::bigint
    RETURNING q.used`;
  return rows[0]?.used ?? null;
}

async function read(tx: Tx, request: Omit<QuotaRequest, 'amount'>): Promise<bigint> {
  const row = await tx.quotaUsage.findUnique({
    where: {
      tenantId_quotaKey_period: {
        tenantId: request.snapshot.tenantId,
        quotaKey: request.key,
        period: periodOf(request),
      },
    },
    select: { used: true },
  });
  return row?.used ?? 0n;
}

function periodOf({ key, fiscalDate }: Pick<QuotaRequest, 'key' | 'fiscalDate'>): string {
  return QUOTAS[key].monthly ? fiscalDate.slice(0, 7) : 'ALL';
}

function checkedAmount({ amount = 1 }: Pick<QuotaRequest, 'amount'>): bigint {
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('A quota counts whole items');
  return BigInt(amount);
}

function scaledLimit(snapshot: EntitlementSnapshot, key: QuotaKey): bigint | null {
  const limit = snapshot.quotas[key];
  return limit === null ? null : BigInt(limit) * BigInt(UNITS_PER_LIMIT[key] ?? 1);
}

/** Rounded up, so that a nearly full megabyte is not shown as free. */
function toLimitUnit(key: QuotaKey, used: bigint): number {
  const unit = BigInt(UNITS_PER_LIMIT[key] ?? 1);
  return Number((used + unit - 1n) / unit);
}

function use({ snapshot, key }: Pick<QuotaRequest, 'snapshot' | 'key'>, used: bigint): QuotaUse {
  const limit = scaledLimit(snapshot, key);
  return {
    key,
    used: toLimitUnit(key, used),
    limit: snapshot.quotas[key],
    isNear: limit !== null && limit > 0n && used * 5n >= limit * 4n,
  };
}
