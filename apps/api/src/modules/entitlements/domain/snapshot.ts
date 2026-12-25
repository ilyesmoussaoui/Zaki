import { createHash } from 'node:crypto';
import {
  FLAG_KEYS,
  MODULE_KEYS,
  QUOTA_KEYS,
  type EntitlementSnapshot,
  type FlagKey,
  type LicenseStatus,
  type Lifecycle,
  type ModuleKey,
  type QuotaKey,
  type StoredFeatures,
  type StoredSchedule,
} from '@zaki/contracts';

/** Everything a guard may ask about, at one moment. A null quota means unlimited. */
export type Features = Pick<EntitlementSnapshot, 'modules' | 'flags' | 'quotas'>;

/** Features that replace the current ones from an instant on, when a trial ends. */
export interface ScheduledFeatures extends Features {
  readonly from: Date;
}

export interface SnapshotContent extends Features {
  readonly lifecycle: Lifecycle;
  readonly preset: string | null;
  readonly schedule: readonly ScheduledFeatures[];
}

/** One stored version. `effectiveSnapshot` turns it into what holds at a given instant. */
export interface PublishedSnapshot extends SnapshotContent {
  readonly tenantId: string;
  readonly version: number;
  readonly resolvedAt: Date;
}

export function fill<K extends string, V>(keys: readonly K[], value: (key: K) => V): Record<K, V> {
  return Object.fromEntries(keys.map((key) => [key, value(key)])) as Record<K, V>;
}

/**
 * What guards and screens read. A trial that has ended and a licence that has lapsed take effect
 * here, at the exact instant, without waiting for a new version.
 */
export function effectiveSnapshot(
  published: PublishedSnapshot,
  now: Date,
  license?: LicenseStatus,
): EntitlementSnapshot {
  const past = published.schedule.filter((step) => step.from.getTime() <= now.getTime());
  const features: Features = past.at(-1) ?? published;
  const lapsed = license?.state === 'LAPSED' || license?.state === 'MISSING';
  const suffix = [
    past.length > 0 ? `.${String(past.length)}` : '',
    license && license.state !== 'VALID' ? `-${license.state.toLowerCase()}` : '',
    license?.clockBehind ? '-clock' : '',
  ].join('');
  return {
    tenantId: published.tenantId,
    version: published.version,
    revision: `${String(published.version)}${suffix}`,
    lifecycle: lapsed && published.lifecycle === 'ACTIVE' ? 'READ_ONLY' : published.lifecycle,
    preset: published.preset,
    modules: features.modules,
    flags: features.flags,
    quotas: features.quotas,
    ...(license ? { license } : {}),
    resolvedAt: published.resolvedAt.toISOString(),
  };
}

export function toStored({ modules, flags, quotas }: Features): StoredFeatures {
  return { modules: { ...modules }, flags: { ...flags }, quotas: { ...quotas } };
}

export function toStoredSchedule(schedule: readonly ScheduledFeatures[]): StoredSchedule {
  return schedule.map((step) => ({ ...toStored(step), from: step.from.toISOString() }));
}

/**
 * Reads a form written by an older or newer release. An unknown key is ignored, a missing module
 * or flag is off, and a missing quota is unlimited: a limit nobody sold is not enforced.
 */
export function fromStored(stored: StoredFeatures): Features {
  const own = <V>(record: Record<string, V>, key: string): V | undefined =>
    Object.hasOwn(record, key) ? record[key] : undefined;
  return {
    modules: fill(MODULE_KEYS, (key) => own(stored.modules, key) ?? false),
    flags: fill(FLAG_KEYS, (key) => own(stored.flags, key) ?? false),
    quotas: fill(QUOTA_KEYS, (key) => own(stored.quotas, key) ?? null),
  };
}

export function fromStoredSchedule(stored: StoredSchedule): ScheduledFeatures[] {
  return stored
    .map((step) => ({ ...fromStored(step), from: new Date(step.from) }))
    .sort((a, b) => a.from.getTime() - b.from.getTime());
}

/** Same content, same hash, whatever the order of the keys. */
export function contentHash(content: SnapshotContent): string {
  return sha256(
    canonicalJson({
      lifecycle: content.lifecycle,
      preset: content.preset,
      ...toStored(content),
      schedule: toStoredSchedule(content.schedule),
    }),
  );
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) =>
    inner !== null && typeof inner === 'object' && !Array.isArray(inner)
      ? Object.fromEntries(Object.entries(inner).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : inner,
  );
}

export function sha256(data: string | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

export interface SnapshotDiff {
  readonly modules: { readonly added: ModuleKey[]; readonly removed: ModuleKey[] };
  readonly flags: { readonly added: FlagKey[]; readonly removed: FlagKey[] };
  readonly quotas: { key: QuotaKey; from: number | null; to: number | null }[];
}

/** `before` is null for a tenant that has no snapshot yet. */
export function diffSnapshots(before: Features | null, after: Features): SnapshotDiff {
  const switches = <K extends string>(
    keys: readonly K[],
    old: Record<K, boolean> | undefined,
    next: Record<K, boolean>,
  ) => ({
    added: keys.filter((key) => next[key] && !old?.[key]),
    removed: keys.filter((key) => !next[key] && old?.[key] === true),
  });
  return {
    modules: switches(MODULE_KEYS, before?.modules, after.modules),
    flags: switches(FLAG_KEYS, before?.flags, after.flags),
    quotas: before
      ? QUOTA_KEYS.filter((key) => before.quotas[key] !== after.quotas[key]).map((key) => ({
          key,
          from: before.quotas[key],
          to: after.quotas[key],
        }))
      : [],
  };
}
