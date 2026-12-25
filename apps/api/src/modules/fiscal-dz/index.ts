import { api } from '@zaki/contracts';
import { route, routeOnce, type ApiModule, type Route } from '../../platform/kernel/index.js';
import type { FiscalDz } from './contract.js';
import * as returns from './g50/filing.js';
import { readProrata, setProrata } from './g50/prorata.js';
import * as views from './g50/views.js';
import { numbering } from './numbering.js';
import type { Deps } from './ports.js';
import { rulesetById, rulesetOn } from './rulesets.js';
import { exportStatement } from './statements/export.js';
import { fileStatement, rectifyStatement } from './statements/filing.js';
import * as statements from './statements/statement.js';
import { taxEntries } from './tax-entries.js';

export type * from './contract.js';
export type * from './ports.js';

export { rulesetDefects } from './rulesets.js';
export { g50Serializer } from './g50/filing.js';

/** What other modules call while they validate a document. It holds no state. */
export const fiscalDz: FiscalDz = { rulesetOn, rulesetById, ...numbering, ...taxEntries };

function statementRoutes(deps: Deps): Route[] {
  const { annual, monthly, readAnnual, readMonthly, readRows } = statements;
  const months = [
    ['CLIENT_MONTHLY', api.clientStatements],
    ['SUPPLIER_MONTHLY', api.supplierStatements],
  ] as const;
  return [
    route(api.etat104.get, ({ params }, ctx) => readAnnual(deps, ctx, params.year)),
    route(api.etat104.rows, ({ params, query }, ctx) =>
      readRows(deps, ctx, annual(params.year), query),
    ),
    route(api.etat104.export, ({ params }, ctx) => exportStatement(deps, ctx, annual(params.year))),
    routeOnce(api.etat104.file, ({ params, body }, ctx, tx) =>
      fileStatement(deps, ctx, tx, annual(params.year), body),
    ),
    routeOnce(api.etat104.rectify, ({ params, body }, ctx, tx) =>
      rectifyStatement(deps, ctx, tx, annual(params.year), body.reason),
    ),
    ...months.flatMap(([kind, endpoints]) => [
      route(endpoints.get, ({ params }, ctx) =>
        readMonthly(deps, ctx, monthly(kind, params.month)),
      ),
      route(endpoints.rows, ({ params, query }, ctx) =>
        readRows(deps, ctx, monthly(kind, params.month), query),
      ),
      route(endpoints.export, ({ params }, ctx) =>
        exportStatement(deps, ctx, monthly(kind, params.month)),
      ),
      routeOnce(endpoints.file, ({ params, body }, ctx, tx) =>
        fileStatement(deps, ctx, tx, monthly(kind, params.month), body),
      ),
      routeOnce(endpoints.rectify, ({ params, body }, ctx, tx) =>
        rectifyStatement(deps, ctx, tx, monthly(kind, params.month), body.reason),
      ),
    ]),
  ];
}

/** Legal rates, returns and statements, as the screens see them. */
export function createFiscalDz(deps: Deps): ApiModule {
  return {
    name: 'fiscal-dz',
    routes: [
      route(api.legalRates.forDate, async ({ query }, ctx) => {
        const { contentSha256, ...ruleset } = await deps.db.withTenant(ctx, (tx) =>
          rulesetOn(tx, query.date),
        );
        return { ...ruleset, sha256: contentSha256, content: ruleset };
      }),

      route(api.g50.year, ({ query }, ctx) => views.readYear(deps, ctx, query.year)),
      route(api.g50.get, ({ params }, ctx) => returns.readMonth(deps, ctx, params.month)),
      route(api.g50.entries, ({ params, query }, ctx) =>
        views.listEntries(deps, ctx, params.month, query),
      ),
      route(api.g50.adjust, ({ params, body }, ctx) =>
        returns.adjust(deps, ctx, params.month, body),
      ),
      route(api.g50.markReady, ({ params, body }, ctx) =>
        returns.markReady(deps, ctx, params.month, body),
      ),
      route(api.g50.reopen, ({ params, body }, ctx) =>
        returns.reopen(deps, ctx, params.month, body),
      ),
      routeOnce(api.g50.file, ({ params, body }, ctx, tx) =>
        returns.file(deps, ctx, tx, params.month, body),
      ),
      routeOnce(api.g50.rectify, ({ params, body }, ctx, tx) =>
        returns.rectify(deps, ctx, tx, params.month, body),
      ),
      route(api.g50.export, ({ params }, ctx) => views.exportMonth(deps, ctx, params.month)),

      route(api.tvaProrata.get, ({ params }, ctx) => readProrata(deps, ctx, params.year)),
      route(api.tvaProrata.set, ({ params, body }, ctx) =>
        setProrata(deps, ctx, params.year, body.rate),
      ),

      ...statementRoutes(deps),
    ],
  };
}
