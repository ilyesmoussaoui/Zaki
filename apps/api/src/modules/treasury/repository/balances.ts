import { sum, toAmount } from '@zaki/fiscal-engine';
import type { TenantTx } from '../../../platform/database/index.js';
import type { DossierContext } from '../../../platform/kernel/index.js';

export interface AccountBalance {
  readonly accountId: string;
  readonly name: string;
  readonly balance: string;
}

/**
 * Summed from the movements and not read from the last one: a van sends its movements later,
 * so the last row of an account is not always its latest day.
 */
export async function balancesOn(
  tx: TenantTx,
  { dossierId }: Pick<DossierContext, 'dossierId'>,
  asOf: string,
): Promise<AccountBalance[]> {
  const accounts = await tx.treasuryAccount.findMany({
    where: { dossierId },
    select: { id: true, name: true },
    orderBy: { code: 'asc' },
  });
  const moved = await tx.treasuryTransaction.groupBy({
    by: ['accountId', 'direction'],
    where: { dossierId, transactionDate: { lte: new Date(`${asOf}T00:00:00.000Z`) } },
    _sum: { amount: true },
  });
  return accounts.map(({ id, name }) => {
    const signed = moved
      .filter((m) => m.accountId === id)
      .map((m) => `${m.direction === 'OUT' ? '-' : ''}${m._sum.amount?.toFixed() ?? '0'}`);
    return { accountId: id, name, balance: toAmount(sum(signed)) };
  });
}
