import { D, toAmount } from '@zaki/fiscal-engine';
import type { $Enums, TenantTx } from '../../../platform/database/index.js';
import { AppError, type ValidationScope } from '../../../platform/kernel/index.js';
import type { TreasuryDeps } from '../ports.js';
import { newId } from '../repository/convert.js';
import { recordInstrumentEvent } from './check-status.js';
import { createPayment, type CreatedPayment } from './create-payment.js';
import { closeInstalments } from './instalments.js';
import {
  accountOf,
  planPayment,
  type AllocationChoice,
  type Plan,
  type ReceiptPart,
} from './plan-payment.js';

export interface SettleRequest {
  readonly side: $Enums.LedgerSide;
  readonly partnerId: string;
  readonly parts: readonly ReceiptPart[];
  readonly allocate: AllocationChoice;
  /** What the user saw on the screen. */
  readonly expectedTotal?: string | undefined;
  readonly cashLimitReason?: string | undefined;
  readonly notes?: string | undefined;
  readonly instalmentId?: string;
  /** The BL this money is received with, kept for its invoice. */
  readonly deliveryId?: string;
}
export interface Settled {
  readonly groupId: string;
  readonly plan: Plan;
  readonly payments: readonly CreatedPayment[];
}

/**
 * Takes money from a client or pays a supplier, by one or several methods, across one or
 * several invoices. Each method is its own numbered receipt. All of them are saved, or none.
 */
export async function settle(
  deps: TreasuryDeps,
  tx: TenantTx,
  v: ValidationScope,
  request: SettleRequest,
): Promise<Settled> {
  const plan = await planPayment(deps, tx, v, request);
  const { partner, ruleset, overLimit, quote } = plan;
  if (request.expectedTotal !== undefined && !D(request.expectedTotal).eq(quote.total)) {
    throw new AppError('treasury.total_changed', { params: { total: quote.total } });
  }
  const [first] = overLimit;
  if (first && !request.cashLimitReason) {
    const { limit, documentTotal } = first;
    throw new AppError('treasury.cash_limit_reason_required', { params: { limit, documentTotal } });
  }

  const isReceipt = request.side === 'CUSTOMER';
  const groupId = await newId(tx);
  const payments: CreatedPayment[] = [];
  for (const [index, part] of plan.parts.entries()) {
    const direction = isReceipt ? 'IN' : 'OUT';
    const inCash = part.mode === 'CASH';
    const account = await accountOf(tx, v, direction, part, `parts.${index}.accountId`);
    const created = await createPayment(deps, tx, v, {
      kind: isReceipt ? 'CUSTOMER_RECEIPT' : 'SUPPLIER_PAYMENT',
      partner,
      account,
      mode: part.mode,
      amount: part.amount,
      stamp: part.stamp,
      reference: part.reference,
      groupId,
      ruleset,
      cashLimitReason: inCash && first ? (request.cashLimitReason ?? null) : null,
      notes: request.notes ?? null,
      label: isReceipt ? 'Règlement client' : 'Règlement fournisseur',
      shares: plan.byPart[index] ?? [],
      newInstrument: part.instrument,
      deliveryId: request.deliveryId,
    });
    payments.push(created);
    if (created.instrument) {
      await recordInstrumentEvent(deps, tx, v, {
        instrument: created.instrument,
        from: null,
        date: v.fiscalDate,
      });
      if (isReceipt) {
        const checksInPortfolio = toAmount(part.amount);
        await deps.partners.ledger.adjustExposure(tx, v, {
          partnerId: partner.id,
          side: 'CUSTOMER',
          checksInPortfolio,
        });
      }
    }
    if (inCash && !isReceipt) {
      await giveBackTva(deps, tx, v, {
        documentIds: overLimit.map((o) => o.documentId),
        paymentId: created.payment.id,
      });
    }
  }
  const last = payments.at(-1);
  if (!isReceipt && last) {
    await closeInstalments(deps, tx, v, {
      partnerId: partner.id,
      paymentId: last.payment.id,
      documentIds: plan.settledPurchases,
      chosenId: request.instalmentId,
    });
  }
  return { groupId, plan, payments };
}

/** The TVA of an invoice paid in cash above the limit is no longer deductible. */
export async function giveBackTva(
  deps: TreasuryDeps,
  tx: TenantTx,
  v: ValidationScope,
  request: { readonly documentIds: readonly string[]; readonly paymentId: string },
): Promise<void> {
  for (const purchaseDocumentId of request.documentIds) {
    await deps.fiscalDz.regulariseCashPurchase(tx, v, {
      purchaseDocumentId,
      avoirIds: await deps.purchases.avoirsOf(tx, purchaseDocumentId),
      paymentId: request.paymentId,
      paymentDate: v.fiscalDate,
    });
  }
}
