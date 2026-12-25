import {
  FLAG_KEYS,
  MODULE_KEYS,
  QUOTA_KEYS,
  type EntitlementSnapshot,
  type FlagKey,
  type ModuleKey,
} from '@zaki/contracts';

/** A snapshot with every key present, as the contract requires. */
export function makeSnapshot({
  modules = [],
  flags = [],
  version = 1,
}: {
  modules?: readonly ModuleKey[];
  flags?: readonly FlagKey[];
  version?: number;
} = {}): EntitlementSnapshot {
  const record = <Key extends string, Value>(keys: readonly Key[], value: (key: Key) => Value) =>
    Object.fromEntries(keys.map((key) => [key, value(key)])) as Record<Key, Value>;
  return {
    tenantId: '01940000-0000-7000-8000-000000000001',
    version,
    revision: `${version}.0`,
    lifecycle: 'ACTIVE',
    preset: null,
    modules: record(MODULE_KEYS, (key) => modules.includes(key)),
    flags: record(FLAG_KEYS, (key) => flags.includes(key)),
    quotas: record(QUOTA_KEYS, () => null),
    resolvedAt: '2027-01-04T08:00:00.000Z',
  };
}
