import { D, toAmount } from '@zaki/fiscal-engine';
import type { TenantTx } from '../../../platform/database/index.js';
import type { ValidationScope } from '../../../platform/kernel/index.js';
import { invalidState, notFound } from '../failures.js';
import type { TreasuryDeps } from '../ports.js';
import { getAccount } from '../repository/accounts.js';
import { dec, isoDate, moneyMode } from '../repository/convert.js';
import {
  recordMovement,
  type ImportedMovement,
  type InstrumentRow,
  type TransactionRow,
} from './record-movement.js';

export interface UndoRequest {
  readonly paymentId: string;
  /** `BOUNCED_CHECK` when the bank refused it, `REVERSAL` otherwise. */
  readonly entryKind: 'BOUNCED_CHECK' | 'REVERSAL';
  readonly label: string;
  readonly instrument?: InstrumentRow;
  readonly date?: string | undefined;
  readonly imported?: ImportedMovement;
}

/**
 * Writes the exact opposite of a validated payment: the ledger entry, the movement and the
 * tax. The invoices it had settled are open again with their own due dates.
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
    include: { treasuryTransactions: true },
  });
  if (!payment) throw notFound();
  const original = payment.treasuryTransactions.find((t) => t.kind !== 'REVERSAL');
  if (!original) throw new Error(`Payment ${payment.id} has no movement`);
  if (payment.treasuryTransactions.some((t) => t.reversesId === original.id)) {
    throw invalidState('REVERSED');
  }

  for (const entry of await ledger.paymentEntries(tx, v, { paymentIds: [payment.id] })) {
    const isCredit = D(entry.amount).lt(0);
    await ledger.post(tx, v, {
      partnerId: entry.partnerId,
      side: entry.side,
      kind: request.entryKind,
      amount: toAmount(D(entry.amount).neg()),
      date: v.fiscalDate,
      dueDate: isCredit ? v.fiscalDate : null,
      reference: payment.number,
      label: request.label,
      paymentId: payment.id,
      reversesId: entry.entryId,
      ...(request.instrument ? { instrumentId: request.instrument.id } : {}),
    });
  }

  const { partnerId, rulesetId } = payment;
  const partner = partnerId ? await deps.partners.identity(tx, partnerId) : null;
  const reversal = await recordMovement(deps, tx, v, {
    account: await getAccount(tx, v, original.accountId),
    kind: 'REVERSAL',
    direction: original.direction === 'IN' ? 'OUT' : 'IN',
    mode: moneyMode(original.mode),
    amount: dec(original.amount),
    stampDuty: dec(original.stampDuty),
    label: request.label,
    reference: original.reference,
    payment,
    instrument: request.instrument ?? null,
    ruleset: rulesetId ? await deps.fiscalDz.rulesetById(tx, rulesetId) : null,
    partner: partner && { id: partner.id, name: partner.legalName },
    reverses: original,
    date: request.date,
    imported: request.imported,
  });
  const taxed = [{ source: 'PAYMENT' as const, sourceId: payment.id }];
  const expense = payment.expenseId
    ? [{ source: 'EXPENSE' as const, sourceId: payment.expenseId }]
    : [];
  for (const source of [...taxed, ...expense]) {
    await deps.fiscalDz.reverseTax(tx, v, {
      ...source,
      by: { source: 'PAYMENT', sourceId: reversal.id },
      date: v.fiscalDate,
      document: { number: payment.number ?? '', date: isoDate(payment.paymentDate) },
    });
  }
  // The instalments it had paid are due again.
  await tx.paymentSchedule.updateMany({
    where: {
      dossierId: v.dossierId,
      // The parts of a split payment covered the instalment together.
      payment: payment.groupId ? { groupId: payment.groupId } : { id: payment.id },
    },
    data: { status: 'PLANNED', paymentId: null, version: { increment: 1 } },
  });
  return reversal;
}
