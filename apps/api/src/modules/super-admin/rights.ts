import type { EntitlementSnapshot, platform, QuotaKey } from '@zaki/contracts';
import type { z } from 'zod';
import type { PlatformTx } from '../../platform/database/index.js';
import { AppError, fiscalDateOf } from '../../platform/kernel/index.js';
import {
  configurationBasis,
  diffSnapshots,
  effectiveSnapshot,
  latestSnapshot,
  loadResolutionInputs,
  quotaUsage,
  resolve,
  type Features,
  type QuotaOrigin,
  type SwitchOrigin,
} from '../entitlements/index.js';

type SwitchView = z.input<typeof platform.entitlementView>['modules']['wholesale_core'];
/** Why a value is what it is, in the words of the platform API. */
type Why = Pick<SwitchView, 'layer' | 'fromPreset' | 'requires'>;

export function why(origin: SwitchOrigin | QuotaOrigin): Why {
  if ('blockedBy' in origin && origin.blockedBy) {
    const block = origin.blockedBy;
    if (block.reason === 'PLANNED')
      return { layer: 'NOT_AVAILABLE', fromPreset: null, requires: [] };
    const requires = block.reason === 'REQUIRES' ? block.missing : [block.module];
    return { layer: 'DEPENDENCY', fromPreset: null, requires };
  }
  const { source } = origin;
  return {
    layer: source.layer === 'REGISTRY' ? 'DEFAULT' : source.layer,
    fromPreset: source.layer === 'PRESET' ? source.preset : null,
    requires: [],
  };
}

/** The rights that follow from the rows as `tx` sees them, uncommitted changes included. */
export async function computeRights(tx: PlatformTx, tenantId: string, now: Date) {
  const inputs = await loadResolutionInputs(tx, tenantId);
  const { snapshot: resolved, origins } = resolve(inputs, now);
  const { lifecycle } = resolved;
  const latest = await latestSnapshot(tx, tenantId);
  const version = latest?.snapshot.version ?? 1;
  return {
    features: resolved as Features,
    origins,
    /** Null for a prospect, which has no rights yet. */
    snapshot:
      lifecycle &&
      effectiveSnapshot({ ...resolved, lifecycle, tenantId, version, resolvedAt: now }, now),
    /** Changes whenever a row that the rights were computed from changes. */
    basis: configurationBasis(inputs),
  };
}

/** What the customer's own servers apply at this moment. */
export async function currentRights(
  tx: PlatformTx,
  tenantId: string,
  now: Date,
): Promise<EntitlementSnapshot> {
  const latest = await latestSnapshot(tx, tenantId);
  if (!latest) throw new AppError('resource.invalid_state', { params: { state: 'PROSPECT' } });
  return effectiveSnapshot(latest.snapshot, now);
}

/** What a customer gains and loses between two sets of rights. */
export function effectOf(before: Features, after: Features) {
  const { modules, flags, quotas } = diffSnapshots(before, after);
  return {
    turnedOn: [...modules.added, ...flags.added],
    turnedOff: { modules: modules.removed, flags: flags.removed },
    quotasChanged: quotas.map(({ key, from, to }) => ({ quota: key, before: from, after: to })),
  };
}

/** How much of each quota is in use, in the unit of its limit. */
export async function usageOf(
  tx: PlatformTx,
  snapshot: EntitlementSnapshot,
  now: Date,
): Promise<Record<QuotaKey, number>> {
  const rows = await quotaUsage(tx, { snapshot, fiscalDate: fiscalDateOf(now) });
  return Object.fromEntries(rows.map(({ key, used }) => [key, used])) as Record<QuotaKey, number>;
}
