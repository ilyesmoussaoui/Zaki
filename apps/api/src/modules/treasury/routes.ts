import { api } from '@zaki/contracts';
import { D } from '@zaki/fiscal-engine';
import type { TenantTx } from '../../platform/database/index.js';
import {
  inDossier,
  route,
  routeOnce,
  type DossierContext,
  type Route,
  type TenantContext,
} from '../../platform/kernel/index.js';
import type { TreasuryDeps } from './ports.js';
import { listChecks, readCheck, summariseChecks } from './repository/checks.js';
import { listClosings, readClosing } from './repository/closings.js';
import { listCategories, listExpenses, readExpense } from './repository/expenses.js';
import { listMovements, presentMovements } from './repository/movements.js';
import { listPayments, readOpenItems, readPayment } from './repository/payments.js';
import { listSchedules } from './repository/schedules.js';
import {
  archiveAccount,
  createAccount,
  listAccounts,
  readAccount,
  updateAccount,
} from './use-cases/accounts.js';
import {
  bounceCheck,
  clearCheck,
  depositChecks,
  endorseCheck,
  withdrawCheck,
} from './use-cases/checks.js';
import { closeDay, previewClosing } from './use-cases/closing.js';
import {
  createCategory,
  createExpense,
  readReceipt,
  updateCategory,
} from './use-cases/expenses.js';
import { allocatePayment, pay, quotePayment, refund, reversePayment } from './use-cases/pay.js';
import {
  cancelSchedule,
  createSchedules,
  paySchedule,
  updateSchedule,
} from './use-cases/schedules.js';
import { transferMoney } from './use-cases/transfer.js';

export function treasuryRoutes(deps: TreasuryDeps): Route[] {
  const { partners } = deps;
  /** Opens the tenant transaction of a request that is not idempotent. */
  const work = <T>(ctx: TenantContext, run: (tx: TenantTx) => Promise<T>): Promise<T> =>
    deps.db.withTenant(ctx, run);
  const read = <T>(
    ctx: TenantContext,
    run: (tx: TenantTx, company: DossierContext) => Promise<T>,
  ): Promise<T> => {
    const company = inDossier(ctx);
    return work(ctx, (tx) => run(tx, company));
  };
  return [
    ...accountRoutes(deps, work, read),
    route(api.payments.list, ({ query }, ctx) =>
      read(ctx, (tx, c) => listPayments(tx, c, partners, query)),
    ),
    route(api.payments.get, ({ params }, ctx) =>
      read(ctx, (tx, c) => readPayment(tx, c, partners, params.id)),
    ),
    route(api.payments.openItems, ({ query }, ctx) =>
      read(ctx, (tx, c) => readOpenItems(tx, c, partners, query)),
    ),
    route(api.payments.quoteReceipt, ({ body }, ctx) =>
      work(ctx, (tx) => quotePayment(deps, tx, ctx, 'CUSTOMER', body)),
    ),
    route(api.payments.quoteSupplierPayment, ({ body }, ctx) =>
      work(ctx, (tx) => quotePayment(deps, tx, ctx, 'SUPPLIER', body)),
    ),
    routeOnce(api.payments.receive, ({ body }, ctx, tx) => pay(deps, tx, ctx, 'CUSTOMER', body)),
    routeOnce(api.payments.paySupplier, ({ body }, ctx, tx) =>
      pay(deps, tx, ctx, 'SUPPLIER', body),
    ),
    routeOnce(api.payments.refund, ({ body }, ctx, tx) => refund(deps, tx, ctx, body)),
    routeOnce(api.payments.allocate, ({ params, body }, ctx, tx) =>
      allocatePayment(deps, tx, ctx, params.id, body),
    ),
    routeOnce(api.payments.reverse, ({ params, body }, ctx, tx) =>
      reversePayment(deps, tx, ctx, params.id, body),
    ),

    route(api.checks.summary, ({ query }, ctx) =>
      read(ctx, (tx, c) => summariseChecks(tx, c, query)),
    ),
    route(api.checks.list, ({ query }, ctx) =>
      read(ctx, (tx, c) => listChecks(tx, c, partners, query)),
    ),
    route(api.checks.get, ({ params }, ctx) =>
      read(ctx, (tx, c) => readCheck(tx, c, partners, params.id)),
    ),
    routeOnce(api.checks.deposit, ({ body }, ctx, tx) => depositChecks(deps, tx, ctx, body)),
    routeOnce(api.checks.clear, ({ params, body }, ctx, tx) =>
      clearCheck(deps, tx, ctx, params.id, body),
    ),
    routeOnce(api.checks.bounce, ({ params, body }, ctx, tx) =>
      bounceCheck(deps, tx, ctx, params.id, body),
    ),
    routeOnce(api.checks.endorse, ({ params, body }, ctx, tx) =>
      endorseCheck(deps, tx, ctx, params.id, body),
    ),
    routeOnce(api.checks.giveBack, ({ params, body }, ctx, tx) =>
      withdrawCheck(deps, tx, ctx, params.id, { ...body, to: 'RESTITUE' }),
    ),
    routeOnce(api.checks.cancel, ({ params, body }, ctx, tx) =>
      withdrawCheck(deps, tx, ctx, params.id, { ...body, to: 'ANNULE' }),
    ),

    route(api.expenseCategories.list, ({ query }, ctx) =>
      work(ctx, (tx) => listCategories(tx, query.archived)),
    ),
    routeOnce(api.expenseCategories.create, ({ body }, ctx, tx) => createCategory(tx, ctx, body)),
    route(api.expenseCategories.update, ({ params, body }, ctx) =>
      work(ctx, (tx) => updateCategory(tx, ctx, params.id, body)),
    ),
    route(api.expenses.list, ({ query }, ctx) =>
      read(ctx, (tx, c) => listExpenses(tx, c, partners, query)),
    ),
    route(api.expenses.get, ({ params }, ctx) =>
      read(ctx, (tx, c) => readExpense(tx, c, partners, params.id)),
    ),
    route(api.expenses.receipt, ({ params }, ctx) =>
      read(ctx, (tx, c) => readReceipt(deps, tx, c, params.id)),
    ),
    routeOnce(api.expenses.create, ({ body }, ctx, tx) => createExpense(deps, tx, ctx, body)),

    route(api.paymentSchedules.list, ({ query }, ctx) =>
      read(ctx, (tx, c) => listSchedules(tx, c, deps, query)),
    ),
    routeOnce(api.paymentSchedules.create, ({ body }, ctx, tx) =>
      createSchedules(deps, tx, ctx, body),
    ),
    route(api.paymentSchedules.update, ({ params, body }, ctx) =>
      work(ctx, (tx) => updateSchedule(deps, tx, ctx, params.id, body)),
    ),
    route(api.paymentSchedules.cancel, ({ params, body }, ctx) =>
      work(ctx, (tx) => cancelSchedule(deps, tx, ctx, params.id, body.version)),
    ),
    routeOnce(api.paymentSchedules.pay, ({ params, body }, ctx, tx) =>
      paySchedule(deps, tx, ctx, params.id, body),
    ),

    route(api.dailyClosings.list, ({ query }, ctx) =>
      read(ctx, (tx, c) => listClosings(tx, c, query)),
    ),
    route(api.dailyClosings.preview, ({ query }, ctx) =>
      work(ctx, (tx) => previewClosing(deps, tx, ctx, query.accountId)),
    ),
    route(api.dailyClosings.get, ({ params }, ctx) =>
      read(ctx, (tx, c) => readClosing(tx, c, params.id)),
    ),
    routeOnce(api.dailyClosings.close, ({ body }, ctx, tx) => closeDay(deps, tx, ctx, body)),
  ];
}

function accountRoutes(
  deps: TreasuryDeps,
  work: <T>(ctx: TenantContext, run: (tx: TenantTx) => Promise<T>) => Promise<T>,
  read: <T>(
    ctx: TenantContext,
    run: (tx: TenantTx, company: DossierContext) => Promise<T>,
  ) => Promise<T>,
): Route[] {
  return [
    route(api.treasuryAccounts.list, ({ query }, ctx) =>
      work(ctx, (tx) => listAccounts(tx, ctx, query)),
    ),
    route(api.treasuryAccounts.get, ({ params }, ctx) =>
      work(ctx, (tx) => readAccount(tx, ctx, params.id)),
    ),
    routeOnce(api.treasuryAccounts.create, ({ body }, ctx, tx) =>
      createAccount(deps, tx, ctx, body),
    ),
    route(api.treasuryAccounts.update, ({ params, body }, ctx) =>
      work(ctx, (tx) => updateAccount(tx, ctx, params.id, body)),
    ),
    route(api.treasuryAccounts.archive, ({ params, body }, ctx) =>
      work(ctx, (tx) => archiveAccount(deps, tx, ctx, params.id, body.version)),
    ),
    route(api.treasuryMovements.list, ({ query }, ctx) =>
      read(ctx, (tx, c) => listMovements(tx, c, query)),
    ),
    routeOnce(api.treasuryTransfers.create, async ({ body }, ctx, tx) => {
      const v = await deps.auditIsca.begin(tx, inDossier(ctx));
      const done = await transferMoney(deps, tx, v, {
        fromAccountId: body.fromAccountId,
        toAccountId: body.toAccountId,
        amount: D(body.amount),
        reference: body.reference ?? null,
        label: body.label ?? 'Transfert interne',
      });
      const [out, into] = await presentMovements(tx, [done.out, done.in]);
      if (!out || !into) throw new Error('A transfer has two sides');
      return { transferId: done.transferId, out, in: into };
    }),
  ];
}
