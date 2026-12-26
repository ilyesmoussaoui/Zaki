import { D, toAmount, type Decimal } from '@zaki/fiscal-engine';
import type { TenantTx } from '../../../platform/database/index.js';
import type { ValidationScope } from '../../../platform/kernel/index.js';
import { publishDomainEvent } from '../../../platform/outbox/index.js';
import { invalidField } from '../failures.js';
import type { TreasuryDeps } from '../ports.js';
import { getAccount, positionOf } from '../repository/accounts.js';
import { isoDate } from '../repository/convert.js';
import { recordMovement } from './record-movement.js';

export interface CountRequest {
  readonly accountId: string;
  readonly counted: Decimal;
  readonly reference: string | null;
  readonly label: string;
}

export async function recordCount(
  deps: TreasuryDeps,
  tx: TenantTx,
  v: ValidationScope,
  { accountId, counted, reference, label }: CountRequest,
): Promise<{ readonly difference: string; readonly isRounding: boolean }> {
  const account = await getAccount(tx, v, accountId);
  // A cashbox of the office is corrected by its closing only, with a reason and an approval.
  if (account.kind !== 'VAN_CASHBOX') throw invalidField('accountId', 'van_cashbox_required');
  const { balance } = await positionOf(tx, account);
  const difference = counted.minus(balance);
  // The smallest coin is one dinar, so less than that is never money lost or found.
  const isRounding = difference.abs().lt(D('1'));
  const result = { difference: toAmount(difference), isRounding };
  if (difference.isZero()) return result;
  const text = `${isRounding ? 'Arrondi' : 'Écart'} ${label}`;
  const movement = await recordMovement(deps, tx, v, {
    account,
    kind: 'CASH_DIFFERENCE',
    direction: difference.gt(0) ? 'IN' : 'OUT',
    mode: 'CASH',
    amount: difference.abs(),
    label: text,
    reference,
    fact: true,
  });
  await publishDomainEvent(tx, {
    tenantId: v.tenantId,
    dossierId: v.dossierId,
    type: 'treasury.cash.counted.v1',
    aggregateType: 'treasury_transaction',
    aggregateId: movement.id,
    payload: {
      date: isoDate(movement.transactionDate),
      number: reference,
      label: text,
      accountName: account.name,
      counted: toAmount(counted),
      ...result,
    },
  });
  return result;
}
