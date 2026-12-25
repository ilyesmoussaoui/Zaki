import { api } from '@zaki/contracts';
import { isNegative } from '../decimal.js';

export const DEPOSITS = '/stock/deposits';

/** Everything that shows a balance, to be asked again after a movement. */
export const MOVED = [
  api.packagingDeposits.balances,
  api.packagingDeposits.ofPartner,
  api.packagingDeposits.movements,
  api.clients.get,
  api.clients.list,
  api.suppliers.get,
  api.suppliers.list,
  api.suppliers.statement,
];
/** Balances are signed from our side; people read "he holds 12" and "we hold 12". */
export const sizeOf = (figure: string): string => (isNegative(figure) ? figure.slice(1) : figure);
