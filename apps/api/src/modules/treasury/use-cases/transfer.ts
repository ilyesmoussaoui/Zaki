import type { Decimal } from '@zaki/fiscal-engine';
import type { TenantTx } from '../../../platform/database/index.js';
import type { ValidationScope } from '../../../platform/kernel/index.js';
import { invalidField } from '../failures.js';
import type { TreasuryDeps } from '../ports.js';
import { getAccount, isCashbox } from '../repository/accounts.js';
import { newId } from '../repository/convert.js';
import { recordMovement } from './record-movement.js';

export interface TransferRequest {
  readonly fromAccountId: string;
  readonly toAccountId: string;
  readonly amount: Decimal;
  readonly reference: string | null;
  readonly label: string;
}

/** Two movements that carry the same transfer id, or none. */
export async function transferMoney(
  deps: TreasuryDeps,
  tx: TenantTx,
  v: ValidationScope,
  request: TransferRequest,
) {
  if (request.fromAccountId === request.toAccountId) throw invalidField('toAccountId', 'same');
  const from = await getAccount(tx, v, request.fromAccountId);
  const to = await getAccount(tx, v, request.toAccountId);
  // Checks move with their own status, never as a sum.
  if (from.kind === 'CHECK_PORTFOLIO') throw invalidField('fromAccountId', 'portfolio');
  if (to.kind === 'CHECK_PORTFOLIO') throw invalidField('toAccountId', 'portfolio');
  const transferGroupId = await newId(tx);
  const side = {
    kind: 'INTERNAL_TRANSFER',
    mode: isCashbox(from) || isCashbox(to) ? 'CASH' : 'BANK_TRANSFER',
    amount: request.amount,
    reference: request.reference,
    label: request.label,
    transferGroupId,
  } as const;
  const out = await recordMovement(deps, tx, v, { ...side, account: from, direction: 'OUT' });
  const into = await recordMovement(deps, tx, v, { ...side, account: to, direction: 'IN' });
  return { transferId: transferGroupId, out, in: into };
}
