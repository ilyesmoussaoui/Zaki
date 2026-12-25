import type { Endpoint } from '@zaki/contracts';
import { api } from '@zaki/contracts';

export const CASHBOXES = '/treasury/cashboxes';
export const PAYMENTS = '/treasury/payments';
export const SCHEDULE = `${PAYMENTS}/schedule`;
export const CHECKS = '/treasury/checks';
export const EXPENSES = '/treasury/expenses';
export const CLOSINGS = '/treasury/closings';

/** Every list that shows money, to be asked again once some has moved. */
export const MONEY: readonly Endpoint[] = [
  api.treasuryAccounts.list,
  api.treasuryAccounts.get,
  api.treasuryMovements.list,
  api.payments.list,
  api.payments.get,
  api.payments.openItems,
  api.paymentSchedules.list,
  api.checks.summary,
  api.checks.list,
  api.checks.get,
  api.expenses.list,
  api.dailyClosings.preview,
  api.clients.list,
  api.clients.get,
  api.clients.openItems,
  api.clients.aging,
  api.clients.statement,
  api.receivables.aging,
  api.suppliers.list,
  api.suppliers.get,
  api.salesDocuments.list,
  api.salesDocuments.get,
  api.purchaseDocuments.list,
  api.purchaseDocuments.get,
];
