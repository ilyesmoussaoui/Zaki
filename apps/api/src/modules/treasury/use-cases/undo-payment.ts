import { D, toAmount } from '@zaki/fiscal-engine';
import type { TenantTx } from '../../../platform/database/index.js';
import type { ValidationScope } from '../../../platform/kernel/index.js';
import { invalidState, notFound } from '../failures.js';
import type { TreasuryDeps } from '../ports.js';
import { getAccount } from '../repository/accounts.js';
import { dec } from '../repository/convert.js';
import { recordStampDuty } from './create-payment.js';
import { undoExpense } from './expense-effects.js';
import { recordMovement, type InstrumentRow, type TransactionRow } from './record-movement.js';

export interface UndoRequest {
  readonly paymentId: string;
  /** `BOUNCED_CHECK` when the bank refused it, `REVERSAL` otherwise. */
  readonly entryKind: 'BOUNCED_CHECK' | 'REVERSAL';
  readonly label: string;
  readonly instrument?: InstrumentRow;
  readonly date?: string | undefined;
}

/**
 * Writes the exact opposite of a validated payment: the movement, the ledger entry and the
 * stamp duty. The invoices it had settled are open again with their own due dates.
 */
export async function undoPayment(
  deps: TreasuryDeps,
  tx: TenantTx,
  v: ValidationScope,
  request: UndoRequest,
): Promise<TransactionRow> {
  const { ledger } = deps.partners;
  const payment = await tx.payment.findFirst({
    where: { id: request.paymentId, dossierId: v.dossierId, status: 'VALIDATED' },
    include: { treasuryTransactions: true, ruleset: true },
  });
  if (!payment) throw notFound();
  const original = payment.treasuryTransactions.find((t) => t.kind !== 'REVERSAL');
  if (!original) throw new Error(`Payment ${payment.id} has no movement`);
  if (payment.treasuryTransactions.some((t) => t.reversesId === original.id)) {
    throw invalidState('REVERSED');
  }

  for (const entry of await ledger.paymentEntries(tx, v, { paymentIds: [payment.id] })) {
    if (entry.reversesId !== null) continue;
    const isCredit = D(entry.amount).lt(0);
    if (isCredit) {
      await ledger.releaseAllocations(tx, v, { creditEntryId: entry.entryId, date: v.fiscalDate });
    }
    const amount = D(entry.amount).neg();
    const { entryId } = await ledger.post(tx, v, {
      partnerId: entry.partnerId,
      side: entry.side,
      kind: request.entryKind,
      amount: toAmount(amount),
      date: v.fiscalDate,
      dueDate: isCredit ? v.fiscalDate : null,
      reference: payment.number,
      label: request.label,
      paymentId: payment.id,
      reversesId: entry.entryId,
      ...(request.instrument ? { instrumentId: request.instrument.id } : {}),
    });
    // The two cancel out, so neither stays in the client's open items. The credit that takes
    // back a refund does stay open: it stands in for the avoir that the refund had used.
    if (isCredit) {
      const to = [{ debitEntryId: entryId, amount: toAmount(amount) }];
      await ledger.allocate(tx, v, { creditEntryId: entry.entryId, date: v.fiscalDate, to });
    }
  }

  const partner = payment.partnerId
    ? await deps.partners.identity(tx, payment.partnerId)
    : null;
  if (payment.expenseId) await undoExpense(deps, tx, v, { payment, partner });
  const ruleset = payment.rulesetId
    ? await deps.fiscalDz.rulesetById(tx, payment.rulesetId)
    : null;
  const reversal = await recordMovement(deps, tx, v, {
    account: await getAccount(tx, v, original.accountId),
    kind: 'REVERSAL',
    direction: original.direction === 'IN' ? 'OUT' : 'IN',
    mode: original.mode as Exclude<typeof original.mode, 'ON_CREDIT' | 'MIXED'>,
    amount: dec(original.amount),
    stampDuty: dec(original.stampDuty),
    label: request.label,
    reference: original.reference,
    payment,
    instrument: request.instrument ?? null,
    ruleset,
    partner: partner && { id: partner.id, name: partner.legalName },
    reverses: original,
    date: request.date,
  });
  if (dec(payment.stampDuty).gt(0)) {
    await recordStampDuty(deps, tx, v, { payment, partner, sign: -1 });
  }
  // What it had planned to pay is due again.
  await tx.paymentSchedule.updateMany({
    where: { paymentId: payment.id, dossierId: v.dossierId },
    data: { status: 'PLANNED', paymentId: null, version: { increment: 1 } },
  });
  return reversal;
}
