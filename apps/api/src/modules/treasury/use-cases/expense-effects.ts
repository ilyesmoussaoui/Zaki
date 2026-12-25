import { toAmount } from '@zaki/fiscal-engine';
import type { TenantTx } from '../../../platform/database/index.js';
import type { ValidationScope } from '../../../platform/kernel/index.js';
import type { NewTaxEntry } from '../../fiscal-dz/index.js';
import type { PartnerIdentity } from '../../partners/index.js';
import type { TreasuryDeps } from '../ports.js';
import { isoDate } from '../repository/convert.js';
import { taxPartner } from './create-payment.js';
import type { PaymentRow } from './record-movement.js';

/** An undone expense gives back the TVA it deducted. */
export async function undoExpense(
  deps: TreasuryDeps,
  tx: TenantTx,
  v: ValidationScope,
  undone: { readonly payment: PaymentRow; readonly partner: PartnerIdentity | null },
): Promise<void> {
  const { payment, partner } = undone;
  if (!payment.expenseId || !payment.rulesetId) return;
  const expense = await tx.expense.findFirstOrThrow({ where: { id: payment.expenseId } });
  if (!expense.isTvaDeductible || !expense.tvaCode) return;
  const { tvaRates } = await deps.fiscalDz.rulesetById(tx, payment.rulesetId);
  const entry: NewTaxEntry = {
    kind: 'TVA_DEDUCTIBLE',
    source: 'EXPENSE',
    sourceId: expense.id,
    sourceLineKey: `${expense.tvaCode}:REVERSAL`,
    rulesetId: payment.rulesetId,
    tvaCode: expense.tvaCode,
    rate: toAmount(tvaRates.find((r) => r.code === expense.tvaCode)?.rate ?? '0'),
    baseHt: toAmount(`-${expense.amountHt.toFixed()}`),
    taxAmount: toAmount(`-${expense.tvaAmount.toFixed()}`),
    taxPointDate: v.fiscalDate,
    document: { number: payment.number ?? '', date: isoDate(payment.paymentDate) },
    partner: partner && taxPartner(partner),
  };
  await deps.fiscalDz.recordTax(tx, v, [entry]);
}
