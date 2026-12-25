import { api } from '@zaki/contracts';
import type { TenantTx } from '../../platform/database/index.js';
import {
  route,
  routeOnce,
  type ApiModule,
  type TenantContext,
} from '../../platform/kernel/index.js';
import type { PreflightCheck } from '../entitlements/index.js';
import type { CommissionSource } from './contract.js';
import type { CommissionDeps } from './ports.js';
import {
  assignRep,
  createPlan,
  listPlans,
  updateAssignment,
  updatePlan,
} from './use-cases/plans.js';
import { showDetail, showMine, showMonth } from './use-cases/read.js';
import { payrollSource, payStatement, validateMonth } from './use-cases/validate.js';

export type * from './contract.js';
export type { CommissionDeps } from './ports.js';

/** Nothing breaks when the module goes, but a rep may be waiting for money. */
export const commissionsPreflight: PreflightCheck = {
  module: 'sales_commissions',
  async run(tx, tenantId) {
    const unpaid = await tx.commissionStatement.count({
      where: { tenantId, status: 'VALIDATED' },
    });
    const code = 'preflight.sales_commissions.unpaid';
    return { blockers: [], warnings: unpaid > 0 ? [{ code, count: unpaid }] : [] };
  },
};

export interface CommissionModule {
  readonly module: ApiModule;
  /** Given to payroll. */
  readonly source: CommissionSource;
}

export function createCommissions(deps: CommissionDeps): CommissionModule {
  const within = <T>(ctx: TenantContext, work: (tx: TenantTx) => Promise<T>) =>
    deps.db.withTenant(ctx, work);
  const { commissionPlans, commissions } = api;
  return {
    source: payrollSource(deps),
    module: {
      name: 'sales-commissions',
      routes: [
        route(commissionPlans.list, ({ query }, ctx) =>
          within(ctx, (tx) => listPlans(tx, ctx, query.archived === 'true')),
        ),
        routeOnce(commissionPlans.create, ({ body }, ctx, tx) => createPlan(tx, ctx, body)),
        route(commissionPlans.update, ({ params, body }, ctx) =>
          within(ctx, (tx) => updatePlan(tx, ctx, params.id, body)),
        ),
        routeOnce(commissionPlans.assign, ({ params, body }, ctx, tx) =>
          assignRep(tx, ctx, params.id, body),
        ),
        route(commissionPlans.updateAssignment, ({ params, body }, ctx) =>
          within(ctx, (tx) => updateAssignment(tx, ctx, params, body)),
        ),
        route(commissions.month, ({ params }, ctx) =>
          within(ctx, (tx) => showMonth(deps, tx, ctx, params.month)),
        ),
        route(commissions.detail, ({ params }, ctx) =>
          within(ctx, (tx) => showDetail(deps, tx, ctx, params)),
        ),
        route(commissions.mine, ({ params }, ctx) =>
          within(ctx, (tx) => showMine(deps, tx, ctx, params.month)),
        ),
        routeOnce(commissions.validate, ({ params, body }, ctx, tx) =>
          validateMonth(deps, tx, ctx, params.month, body),
        ),
        routeOnce(commissions.pay, ({ params, body }, ctx, tx) =>
          payStatement(deps, tx, ctx, params.id, body),
        ),
      ],
    },
  };
}
