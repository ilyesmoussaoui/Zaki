import type { Database } from '../../platform/database/index.js';
import { chainCalls } from './chain.js';
import type { AuditIsca } from './contract.js';
import type { OwnNode } from './ports.js';

export type * from './contract.js';
export type { OwnNode } from './ports.js';

export interface AuditIscaModule {
  readonly calls: AuditIsca;
  /** The latest legal record of a customer. A local server checks its own clock with it. */
  lastRecordedAt(tenantId: string): Promise<Date | null>;
}

export function createAuditIsca(deps: {
  readonly db: Database;
  readonly own: OwnNode;
}): AuditIscaModule {
  return {
    calls: chainCalls(deps.own),
    lastRecordedAt: (tenantId) =>
      deps.db.withTenant({ tenantId }, async (tx) => {
        const last = await tx.iscaChainEntry.aggregate({ _max: { occurredAt: true } });
        return last._max.occurredAt;
      }),
  };
}
