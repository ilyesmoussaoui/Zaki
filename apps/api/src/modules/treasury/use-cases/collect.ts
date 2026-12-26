import { toAmount, ZERO } from '@zaki/fiscal-engine';
import type { TenantTx } from '../../../platform/database/index.js';
import type { DossierContext, ValidationScope } from '../../../platform/kernel/index.js';
import type { CollectRequest, CollectResult, PaymentPart } from '../../sales-wholesale/index.js';
import type { StampQuote } from '../contract.js';
import type { TreasuryDeps } from '../ports.js';
import { planParts, type PlannedPart, type ReceiptPart } from './plan-payment.js';
import { settle } from './settle.js';

const receiptPart = (part: PaymentPart): ReceiptPart => ({
  mode: part.mode,
  accountId: part.accountId ?? undefined,
  reference: part.reference ?? part.instrument?.number,
  ...(part.amount.kind === 'TENDERED'
    ? { tendered: part.amount.value }
    : { amount: part.amount.value }),
  ...(part.instrument
    ? {
        instrument: {
          bankName: part.instrument.bankName,
          drawerName: part.instrument.drawerName ?? undefined,
          drawerRib: part.instrument.drawerRib ?? undefined,
          scanFileId: part.instrument.scanFileId ?? undefined,
          issuedOn: part.instrument.issuedOn,
          dueDate: part.instrument.dueDate,
        },
      }
    : {}),
});

const quoted = (part: PlannedPart): StampQuote => {
  const duty = part.stamp?.duty ?? ZERO;
  return {
    mode: part.mode,
    settled: toAmount(part.amount),
    stampDuty: toAmount(duty),
    amountDue: toAmount(part.amount.plus(duty)),
    change: toAmount(part.change),
  };
};

export async function quoteStamp(
  deps: TreasuryDeps,
  tx: TenantTx,
  ctx: DossierContext,
  parts: readonly PaymentPart[],
): Promise<StampQuote[]> {
  const ruleset = await deps.fiscalDz.rulesetOn(tx, ctx.fiscalDate);
  return planParts(ruleset, 'IN', parts.map(receiptPart)).map(quoted);
}

/** Paid at the counter, in the transaction that validates the invoice or the delivery note. */
export async function collect(
  deps: TreasuryDeps,
  tx: TenantTx,
  v: ValidationScope,
  request: CollectRequest,
): Promise<CollectResult> {
  const { plan, payments } = await settle(deps, tx, v, {
    side: 'CUSTOMER',
    partnerId: request.partnerId,
    parts: request.parts.map(receiptPart),
    ...(request.debitEntryId === null
      ? { allocate: 'NONE', deliveryId: request.salesDocumentId }
      : { allocate: { only: request.debitEntryId } }),
  });
  return {
    receipts: plan.parts.flatMap((part, index) => {
      const payment = payments[index]?.payment;
      return payment
        ? [{ paymentId: payment.id, number: payment.number ?? '', ...quoted(part) }]
        : [];
    }),
  };
}
