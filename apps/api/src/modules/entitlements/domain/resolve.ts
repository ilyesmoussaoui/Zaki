import {
  FLAG_KEYS,
  FLAGS,
  MODULE_KEYS,
  MODULES,
  QUOTA_KEYS,
  type FlagKey,
  type Lifecycle,
  type ModuleKey,
  type QuotaKey,
} from '@zaki/contracts';
import {
  canonicalJson,
  fill,
  sha256,
  type Features,
  type ScheduledFeatures,
  type SnapshotContent,
} from './snapshot.js';

export type TenantStatus = 'PROSPECT' | 'TRIAL' | 'ACTIVE' | 'PAST_DUE' | 'SUSPENDED' | 'ARCHIVED';

/** A prospect cannot log in, so it has no lifecycle and no snapshot. */
const LIFECYCLE_OF: Record<TenantStatus, Lifecycle | null> = {
  PROSPECT: null,
  TRIAL: 'ACTIVE',
  ACTIVE: 'ACTIVE',
  PAST_DUE: 'ACTIVE',
  SUSPENDED: 'READ_ONLY',
  ARCHIVED: 'ARCHIVED',
};

export interface PresetLayer {
  readonly code: string;
  readonly modules: Readonly<Partial<Record<ModuleKey, boolean>>>;
  readonly flags: Readonly<Partial<Record<FlagKey, boolean>>>;
  /** A key that is present with null means unlimited. An absent key inherits. */
  readonly quotas: Readonly<Partial<Record<QuotaKey, number | null>>>;
}

export interface SwitchOverride {
  readonly state: 'INHERIT' | 'ON' | 'OFF';
  readonly expiresAt: Date | null;
}

export interface QuotaOverride {
  readonly limit: number | null;
  readonly expiresAt: Date | null;
}

export interface ResolutionInputs {
  readonly status: TenantStatus;
  /** Root ancestor first, the tenant's own preset last. */
  readonly presets: readonly PresetLayer[];
  readonly modules: Readonly<Partial<Record<ModuleKey, SwitchOverride>>>;
  readonly flags: Readonly<Partial<Record<FlagKey, SwitchOverride>>>;
  readonly quotas: Readonly<Partial<Record<QuotaKey, QuotaOverride>>>;
}

export type Source =
  | { readonly layer: 'REGISTRY' }
  | { readonly layer: 'PRESET'; readonly preset: string }
  | { readonly layer: 'OVERRIDE'; readonly expiresAt: Date | null };

/** Why a feature that a layer switched on is off all the same. */
export type Block =
  | { readonly reason: 'PLANNED' }
  | { readonly reason: 'REQUIRES'; readonly missing: ModuleKey[] }
  | { readonly reason: 'MODULE_OFF'; readonly module: ModuleKey };

export interface SwitchOrigin {
  readonly value: boolean;
  /** What the layers asked for, before dependencies and availability. */
  readonly requested: boolean;
  readonly source: Source;
  readonly blockedBy: Block | null;
}

export interface QuotaOrigin {
  readonly value: number | null;
  readonly source: Source;
}

export interface Origins {
  readonly modules: Readonly<Record<ModuleKey, SwitchOrigin>>;
  readonly flags: Readonly<Record<FlagKey, SwitchOrigin>>;
  readonly quotas: Readonly<Record<QuotaKey, QuotaOrigin>>;
}

export interface ResolvedSnapshot extends Omit<SnapshotContent, 'lifecycle'> {
  /** null for a prospect. */
  readonly lifecycle: Lifecycle | null;
}

export interface Resolution {
  readonly snapshot: ResolvedSnapshot;
  readonly origins: Origins;
}

/** Resolution of contracts.md, section 9. Pure: the same inputs and instant give the same answer. */
export function resolve(inputs: ResolutionInputs, now: Date): Resolution {
  const { features, origins } = resolveAt(inputs, now);
  return {
    snapshot: {
      ...features,
      lifecycle: LIFECYCLE_OF[inputs.status],
      preset: inputs.presets.at(-1)?.code ?? null,
      schedule: upcoming(inputs, now, features),
    },
    origins,
  };
}

function resolveAt(inputs: ResolutionInputs, at: Date): { features: Features; origins: Origins } {
  const modules = resolveModules(inputs, at);
  const flags = fill(FLAG_KEYS, (key): SwitchOrigin => {
    const owner = FLAGS[key].module;
    const { requested, source } = requestedSwitch(
      FLAGS[key].default,
      inputs.presets.map((preset) => [preset.code, preset.flags[key]]),
      inputs.flags[key],
      at,
    );
    const blocked = requested && !modules[owner].value;
    return {
      value: requested && !blocked,
      requested,
      source,
      blockedBy: blocked ? { reason: 'MODULE_OFF', module: owner } : null,
    };
  });
  const quotas = fill(QUOTA_KEYS, (key): QuotaOrigin => {
    const override = inputs.quotas[key];
    if (override && isLive(override.expiresAt, at)) {
      return {
        value: override.limit,
        source: { layer: 'OVERRIDE', expiresAt: override.expiresAt },
      };
    }
    for (const preset of [...inputs.presets].reverse()) {
      const limit = preset.quotas[key];
      if (limit !== undefined) {
        return { value: limit, source: { layer: 'PRESET', preset: preset.code } };
      }
    }
    return { value: null, source: { layer: 'REGISTRY' } };
  });
  return {
    features: {
      modules: fill(MODULE_KEYS, (key) => modules[key].value),
      flags: fill(FLAG_KEYS, (key) => flags[key].value),
      quotas: fill(QUOTA_KEYS, (key) => quotas[key].value),
    },
    origins: { modules, flags, quotas },
  };
}

function resolveModules(inputs: ResolutionInputs, at: Date): Record<ModuleKey, SwitchOrigin> {
  const done = new Map<ModuleKey, SwitchOrigin>();
  const visit = (key: ModuleKey): SwitchOrigin => {
    const known = done.get(key);
    if (known) return known;
    const definition = MODULES[key];
    const isCore = 'core' in definition;
    const asked = requestedSwitch(
      isCore,
      inputs.presets.map((preset) => [preset.code, preset.modules[key]]),
      inputs.modules[key],
      at,
    );
    // Core stays on whatever a layer says: switching a customer off is the lifecycle's job.
    const { requested, source }: RequestedSwitch =
      isCore && !asked.requested ? { requested: true, source: { layer: 'REGISTRY' } } : asked;
    // The registry test proves there is no cycle, so this recursion ends.
    const missing = definition.requires.filter((required) => !visit(required).value);
    const blockedBy: Block | null = !requested
      ? null
      : definition.availability === 'PLANNED'
        ? { reason: 'PLANNED' }
        : missing.length > 0
          ? { reason: 'REQUIRES', missing }
          : null;
    const origin = { value: requested && blockedBy === null, requested, source, blockedBy };
    done.set(key, origin);
    return origin;
  };
  return fill(MODULE_KEYS, visit);
}

interface RequestedSwitch {
  readonly requested: boolean;
  readonly source: Source;
}

function requestedSwitch(
  registryDefault: boolean,
  presets: readonly (readonly [code: string, value: boolean | undefined])[],
  override: SwitchOverride | undefined,
  at: Date,
): RequestedSwitch {
  if (override && override.state !== 'INHERIT' && isLive(override.expiresAt, at)) {
    return {
      requested: override.state === 'ON',
      source: { layer: 'OVERRIDE', expiresAt: override.expiresAt },
    };
  }
  for (const [preset, value] of [...presets].reverse()) {
    if (value !== undefined) return { requested: value, source: { layer: 'PRESET', preset } };
  }
  return { requested: registryDefault, source: { layer: 'REGISTRY' } };
}

/** An override that expires at noon no longer applies at noon. */
function isLive(expiresAt: Date | null, at: Date): boolean {
  return expiresAt === null || expiresAt.getTime() > at.getTime();
}

function upcoming(inputs: ResolutionInputs, now: Date, current: Features): ScheduledFeatures[] {
  const overrides = [
    ...Object.values(inputs.modules),
    ...Object.values(inputs.flags),
    ...Object.values(inputs.quotas),
  ];
  const instants = new Set(
    overrides
      .map((override) => override.expiresAt?.getTime())
      .filter((time) => time !== undefined && time > now.getTime()),
  ) as Set<number>;
  const steps: ScheduledFeatures[] = [];
  let previous = current;
  for (const time of [...instants].sort((a, b) => a - b)) {
    const from = new Date(time);
    const { features } = resolveAt(inputs, from);
    if (canonicalJson(features) === canonicalJson(previous)) continue;
    steps.push({ ...features, from });
    previous = features;
  }
  return steps;
}

/**
 * Identifies the configuration behind a preview. Two operators who edit the same customer are told
 * apart by it even when the first edit did not change the resolved result.
 */
export function configurationBasis(inputs: ResolutionInputs): string {
  return sha256(canonicalJson(inputs));
}
