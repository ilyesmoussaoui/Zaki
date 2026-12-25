import { api } from '@zaki/contracts';
import { route, type ApiModule } from '../../platform/kernel/index.js';
import { chainCalls } from './chain.js';
import { listCommitments, readCommitment } from './commitments.js';
import type { AuditIsca, Evidence } from './contract.js';
import { chainEvents, eventRecorder, takeOver } from './events.js';
import { evidence } from './evidence.js';
import * as integrity from './integrity.js';
import type { Deps } from './ports.js';
import { seal } from './seals.js';

export type * from './contract.js';
export type { Deps, OwnNode } from './ports.js';

export interface AuditIscaModule {
  readonly module: ApiModule;
  readonly calls: AuditIsca;
  /** The latest legal record of a customer. A local server checks its own clock with it. */
  lastRecordedAt(tenantId: string): Promise<Date | null>;
  /** What a person should know about the chain before filing a return. */
  readonly declarationCheck: typeof integrity.declarationCheck;
  /** For the export pack. */
  readonly evidence: Evidence;
}

export function createAuditIsca(given: Deps): AuditIscaModule {
  const deps: Deps = {
    ...given,
    // Read at each check: the modules that bring them need this one first, so they join later.
    get serializers() {
      return [chainEvents, ...given.serializers];
    },
  };
  const chain = chainCalls(deps.own);
  return {
    calls: { ...chain, recordEvent: eventRecorder(chain.append), takeOver: takeOver(chain) },
    lastRecordedAt: (tenantId) =>
      deps.db.withTenant({ tenantId }, async (tx) => {
        const last = await tx.iscaChainEntry.aggregate({ _max: { occurredAt: true } });
        return last._max.occurredAt;
      }),
    declarationCheck: integrity.declarationCheck,
    evidence: evidence(deps),
    module: {
      name: 'audit-isca',
      routes: [
        route(api.integrity.state, (_, ctx) => integrity.readState(deps, ctx)),
        route(api.integrity.verify, (_, ctx) => integrity.runVerification(deps, ctx)),
        route(api.integrity.report, ({ params }, ctx) =>
          integrity.readReport(deps, ctx, params.id),
        ),
        route(api.integrity.lookup, ({ query }, ctx) =>
          integrity.lookUp(deps, ctx, query.recordHash),
        ),
        route(api.integrity.commitments, (_, ctx) => listCommitments(deps, ctx)),
        route(api.integrity.commitmentDocument, ({ params }, ctx) =>
          readCommitment(deps, ctx, params.id),
        ),
      ],
      events: [
        {
          name: 'audit-isca.seal-after-closing',
          type: 'treasury.day.closed.v1',
          handle: async (event, tx) => {
            await seal(tx, deps, event.tenantId, deps.clock());
          },
        },
      ],
      jobs: [
        {
          name: 'audit-isca.seal-daily',
          everySeconds: 3600,
          run: (now) => integrity.sealDaily(deps, now),
        },
        {
          name: 'audit-isca.verify-daily',
          everySeconds: 3600,
          run: (now) => integrity.verifyDaily(deps, now),
        },
      ],
    },
  };
}
