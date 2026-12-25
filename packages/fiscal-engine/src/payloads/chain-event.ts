import type { CanonicalValue } from '../canonical.js';

export interface ChainEventRecord {
  readonly id: string;
  readonly tenantId: string;
  readonly dossierId: string;
  /** `RESTORE`, `NODE_RETIREMENT` or `RECOVERED_IMPORT`. */
  readonly kind: string;
  /** Numbers as text: the hashed form has no JSON number. */
  readonly details: CanonicalValue;
  readonly reason: string;
  readonly userId: string | null;
}

/** `chain_event.v1` of fiscal-dz.md, section 3. A changed layout needs a `v2`. */
export const chainEventPayload = (e: ChainEventRecord) => ({
  schema: 'chain_event.v1',
  id: e.id,
  tenant_id: e.tenantId,
  dossier_id: e.dossierId,
  kind: e.kind,
  details: e.details,
  reason: e.reason,
  user_id: e.userId,
});
