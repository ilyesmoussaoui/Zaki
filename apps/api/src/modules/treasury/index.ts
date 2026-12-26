import { D } from '@zaki/fiscal-engine';
import type { ApiModule } from '../../platform/kernel/index.js';
import type { ChainSerializer } from '../audit-isca/index.js';
import type { PrintSources } from '../custom-fields/index.js';
import type { PreflightCheck } from '../entitlements/index.js';
import type { DeclarationProbe } from '../fiscal-dz/index.js';
import type { Collections, Treasury } from './contract.js';
import type { TreasuryDeps } from './ports.js';
import { balancesOn } from './repository/balances.js';
import { portfolioAccount } from './repository/accounts.js';
import { closingPayloads, openCashDays } from './repository/closings.js';
import { collections } from './repository/collections.js';
import { printSources } from './repository/prints.js';
import { transactionPayloads } from './repository/transactions.js';
import { treasuryRoutes } from './routes.js';
import { collect, quoteStamp } from './use-cases/collect.js';
import { createExpense } from './use-cases/expenses.js';
import { importClosing, importTransaction } from './use-cases/import-van.js';
import { recordCount } from './use-cases/record-count.js';
import { transferMoney } from './use-cases/transfer.js';

export type * from './contract.js';
export { provisionTreasury } from './use-cases/provision.js';
export type { PurchaseReader, TreasuryDeps } from './ports.js';

export const transactionSerializer: ChainSerializer = {
  type: 'TREASURY_TRANSACTION',
  payloads: transactionPayloads,
};
export const closingSerializer: ChainSerializer = {
  type: 'DAILY_CLOSING',
  payloads: closingPayloads,
};

/** The portfolio cannot disappear while the bank or a client still has something to answer. */
export const checkPortfolioPreflight: PreflightCheck = {
  module: 'wholesale_core',
  flag: 'enable_check_portfolio',
  async run(tx, tenantId) {
    const waiting = await tx.paymentInstrument.count({
      where: { tenantId, status: { in: ['RECU', 'REMIS_EN_BANQUE', 'IMPAYE'] } },
    });
    const code = 'preflight.enable_check_portfolio.checks_waiting';
    return { blockers: waiting > 0 ? [{ code, count: waiting }] : [], warnings: [] };
  },
};

/** Shown before a return is filed: cash of the period that no Z closing covers yet. */
export const openCashDaysProbe: DeclarationProbe = async (tx, { dossierId, from, to }) => {
  const count = await openCashDays(tx, dossierId, { from, to });
  if (count === 0) return [];
  return [{ code: 'CASHBOX_NOT_CLOSED', severity: 'WARNING', count, params: {} }];
};

/** For the controls of accounting: what each account held at the end of a day. */
export const treasuryBalancesOn = balancesOn;

export interface TreasuryModule {
  readonly module: ApiModule;
  readonly calls: Treasury;
  /** Given to commissions. */
  readonly collections: Collections;
  /** Given to the printing module. */
  readonly prints: Pick<PrintSources, 'payment' | 'dailyClosing'>;
}

export function createTreasury(deps: TreasuryDeps): TreasuryModule {
  return {
    module: { name: 'treasury', routes: treasuryRoutes(deps) },
    calls: {
      collect: (tx, v, request) => collect(deps, tx, v, request),
      quoteStamp: (tx, ctx, parts) => quoteStamp(deps, tx, ctx, parts),
      ensureCheckPortfolio: async (tx, v) => {
        const { id, code } = await portfolioAccount(tx, v);
        return { id, code };
      },
      moveCash: async (tx, v, transfer) => {
        const amount = D(transfer.amount);
        const { transferId } = await transferMoney(deps, tx, v, { ...transfer, amount });
        return { transferId };
      },
      recordCount: (tx, v, count) =>
        recordCount(deps, tx, v, { ...count, counted: D(count.counted) }),
      importTransaction: (tx, device, record, stamp, details) =>
        importTransaction(deps, tx, device, record, stamp, details),
      importClosing: (tx, device, record, stamp) => importClosing(tx, device, record, stamp),
    },
    collections: {
      ...collections,
      payExpense: async (tx, ctx, expense) => {
        const { payment } = await createExpense(deps, tx, ctx, expense);
        return { paymentId: payment.id };
      },
    },
    prints: printSources(deps.partners),
  };
}
