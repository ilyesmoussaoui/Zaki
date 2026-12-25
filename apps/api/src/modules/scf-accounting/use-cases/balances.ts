import type { TenantTx } from '../../../platform/database/index.js';
import { AppError } from '../../../platform/kernel/index.js';
import { D, sum, ZERO, type Decimal } from '../domain/amounts.js';
import { net, type Movement } from '../domain/trial-balance.js';
import * as queries from '../report-queries.js';
import * as repo from '../repository.js';

export interface AccountMovements {
  readonly accountId: string;
  readonly code: string;
  readonly partnerId: string | null;
  readonly rows: readonly Movement[];
  readonly net: Decimal;
}

/** Reports stay inside one accounting year: its opening entry separates it from the others. */
export async function rangeOf(
  tx: TenantTx,
  c: repo.Company,
  { from, to }: { readonly from: string; readonly to: string },
): Promise<queries.Range> {
  const year = await repo.yearOn(tx, c, from);
  if (to < from || to > year.endsOn) {
    throw new AppError('request.invalid', { fields: [{ path: 'to', code: 'sameYear' }] });
  }
  return { from, to, yearStart: year.startsOn };
}

/**
 * Every account with its movements. Income and expense of an earlier year that is not closed
 * yet appear on account 120 or 129, where the closing entry will put them.
 */
export async function accountBalances(
  tx: TenantTx,
  c: repo.Company,
  range: { readonly from: string; readonly to: string },
  filter: { readonly byPartner?: boolean; readonly code?: string } = {},
): Promise<{ balances: AccountMovements[]; result: Decimal }> {
  const accounts = await repo.accountsByCode(tx, c);
  // Account 12 also shows the result of earlier years, which is read from classes 6 and 7.
  const wantsPrior = !filter.code || ['120', '129'].some((r) => r.startsWith(filter.code ?? ''));
  const rows = await queries.balances(tx, c, await rangeOf(tx, c, range), {
    ...(filter.byPartner ? { byPartner: true } : {}),
    ...(filter.code && !wantsPrior ? { code: filter.code } : {}),
  });
  const groups = new Map<string, { code: string; partnerId: string | null; rows: Movement[] }>();
  const add = (accountId: string, code: string, partnerId: string | null, row: Movement) => {
    const key = `${accountId}:${partnerId ?? ''}`;
    const group = groups.get(key) ?? { code, partnerId, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  };
  const prior = rows.filter((r) => r.bucket === 'PRIOR');
  for (const r of rows) if (r.bucket !== 'PRIOR') add(r.account_id, r.code, r.partner_id, r);
  const waiting = net(prior);
  if (!waiting.isZero()) {
    const account = repo.found(accounts.get(waiting.gt(0) ? '129' : '120'));
    add(account.id, account.code, null, {
      bucket: 'PRIOR',
      debit: sum(prior.map((r) => D(r.debit))).toFixed(4),
      credit: sum(prior.map((r) => D(r.credit))).toFixed(4),
    });
  }
  const balances = [...groups]
    .map(([key, g]) => ({
      ...g,
      accountId: key.slice(0, key.indexOf(':')),
      net: net(g.rows),
    }))
    .filter((b) => !filter.code || b.code.startsWith(filter.code))
    .sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : 0));
  const result = balances
    .filter((b) => b.code >= '6')
    .reduce((total, b) => total.minus(b.net), ZERO);
  return { balances, result };
}
