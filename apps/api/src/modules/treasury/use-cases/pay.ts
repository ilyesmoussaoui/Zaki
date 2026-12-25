import type { api } from '@zaki/contracts';
import { D, stampCredit, stampDutyFor, sum, toAmount, ZERO } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import { recordAudit, type $Enums, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type TenantContext,
  type ValidationScope,
} from '../../../platform/kernel/index.js';
import { settleInOrder } from '../domain/allocation.js';
import { fiscalInput, invalidField, invalidState, notFound } from '../failures.js';
import type { TreasuryDeps } from '../ports.js';
import { dec } from '../repository/convert.js';
import { presentPayments, readPayment } from '../repository/payments.js';
import { createPayment } from './create-payment.js';
import { closeInstalments } from './instalments.js';
import {
  accountOf,
  debtsOf,
  invoicesOverCashLimit,
  partnerFor,
  planPayment,
  planShares,
  requireReference,
} from './plan-payment.js';
import { giveBackTva, settle } from './settle.js';
import { undoPayment } from './undo-payment.js';

type Body<K extends keyof typeof api.payments> = (typeof api.payments)[K] extends {
  body: infer B extends z.ZodType;
}
  ? z.output<B>
  : never;

export async function quotePayment(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  side: $Enums.LedgerSide,
  body: Body<'quoteReceipt'>,
) {
  return (await planPayment(deps, tx, inDossier(request), { side, ...body })).quote;
}

export async function pay(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  side: $Enums.LedgerSide,
  body: Body<'receive'> & { readonly cashLimitReason?: string | undefined },
) {
  const ctx = inDossier(request);
  const v = await deps.auditIsca.begin(tx, ctx);
  const { groupId, plan, payments } = await settle(deps, tx, v, { side, ...body });
  const ids = payments.map((p) => p.payment.id);
  return {
    groupId,
    payments: await presentPayments(tx, ctx, deps.partners, ids),
    quote: plan.quote,
  };
}

export async function refund(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  body: Body<'refund'>,
) {
  const ctx = inDossier(request);
  const v = await deps.auditIsca.begin(tx, ctx);
  const { side, mode, reference = null } = body;
  const amount = D(body.amount);
  const partner = await partnerFor(deps, tx, body.partnerId, side);
  const ruleset = await deps.fiscalDz.rulesetOn(tx, v.fiscalDate);
  requireReference(ruleset, mode, reference, 'reference');

  // Only money that is not matched to an invoice can go back.
  const items = await deps.partners.ledger.openItems(tx, v, { partnerId: partner.id, side });
  const credits = items
    .map((i) => ({ entryId: i.entryId, left: D(i.remaining).neg() }))
    .filter((c) => c.left.gt(0));
  const available = sum(credits.map((c) => c.left));
  if (amount.gt(available)) {
    throw new AppError('treasury.over_allocated', {
      params: { reference: null, left: toAmount(available) },
    });
  }
  const isToClient = side === 'CUSTOMER';
  if (body.refundOfId && !isToClient) throw invalidField('refundOfId', 'client_only');
  const direction = isToClient ? 'OUT' : 'IN';
  const { payment } = await createPayment(deps, tx, v, {
    kind: isToClient ? 'CUSTOMER_REFUND' : 'SUPPLIER_REFUND',
    partner,
    account: await accountOf(tx, v, direction, {
      mode,
      accountId: body.accountId,
      instrument: null,
    }),
    mode,
    amount,
    // Cash that comes in is cash received, whoever pays it.
    stamp: isToClient ? null : fiscalInput('amount', () => stampDutyFor(ruleset, mode, amount)),
    stampCredit:
      body.refundOfId && mode === 'CASH'
        ? await dutyToGiveBack(tx, v, body.refundOfId, partner.id, body.amount)
        : ZERO,
    refundOfId: body.refundOfId ?? null,
    reference,
    ruleset,
    notes: body.reason,
    label: isToClient ? 'Remboursement client' : 'Remboursement fournisseur',
    shares: settleInOrder(amount, credits),
  });
  return readPayment(tx, ctx, deps.partners, payment.id);
}

/** fiscal-dz.md, section 6.5: in proportion to what has been refunded in cash so far. */
async function dutyToGiveBack(
  tx: TenantTx,
  v: ValidationScope,
  receiptId: string,
  partnerId: string,
  amount: string,
) {
  const receipt = await tx.payment.findFirst({
    where: { id: receiptId, dossierId: v.dossierId, partnerId, direction: 'IN' },
    include: {
      treasuryTransactions: { select: { kind: true } },
      paymentsAsRefundOf: {
        where: { mode: 'CASH', treasuryTransactions: { none: { kind: 'REVERSAL' } } },
      },
    },
  });
  if (!receipt) throw invalidField('refundOfId', 'unknown');
  if (receipt.treasuryTransactions.some((t) => t.kind === 'REVERSAL')) {
    throw invalidState('REVERSED');
  }
  const earlier = receipt.paymentsAsRefundOf;
  return fiscalInput('amount', () =>
    stampCredit({
      originalDuty: dec(receipt.stampDuty),
      originalAmount: dec(receipt.amount),
      totalRefunded: sum([amount, ...earlier.map((p) => dec(p.amount))]),
      alreadyCredited: sum(earlier.map((p) => dec(p.stampCredit))),
    }),
  );
}

export async function allocatePayment(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  id: string,
  body: Body<'allocate'>,
) {
  const ctx = inDossier(request);
  const v = await deps.auditIsca.begin(tx, ctx);
  const payment = await tx.payment.findFirst({
    where: { id, dossierId: ctx.dossierId, status: 'VALIDATED' },
  });
  if (!payment) throw notFound();
  const { ledger } = deps.partners;
  const entries = await ledger.paymentEntries(tx, v, { paymentIds: [id] });
  const credit = entries.find((e) => D(e.remaining).lt(0));
  if (!credit) throw invalidState('NOTHING_LEFT');
  const { side, partnerId } = credit;
  const debts = await debtsOf(deps, tx, v, partnerId, side);
  const shares = planShares(D(credit.remaining).neg(), debts, body.allocate);
  if (shares.length === 0) throw invalidState('NOTHING_TO_SETTLE');

  const paysCash = side === 'SUPPLIER' && payment.mode === 'CASH';
  const overLimit = paysCash
    ? invoicesOverCashLimit(await deps.fiscalDz.rulesetOn(tx, v.fiscalDate), debts, shares)
    : [];
  const [first] = overLimit;
  if (first && !body.cashLimitReason) {
    const { limit, documentTotal } = first;
    throw new AppError('treasury.cash_limit_reason_required', { params: { limit, documentTotal } });
  }
  await ledger.allocate(tx, v, {
    creditEntryId: credit.entryId,
    date: v.fiscalDate,
    to: shares.map((s) => ({ debitEntryId: s.entryId, amount: toAmount(s.amount) })),
  });
  if (first) {
    await giveBackTva(deps, tx, v, {
      documentIds: overLimit.map((o) => o.documentId),
      paymentId: id,
    });
    // The payment is frozen, so the reason given later is kept in the journal.
    await recordAudit(tx, request, {
      action: 'treasury.cash_limit.accepted',
      entityType: 'payment',
      entityId: id,
      reason: body.cashLimitReason ?? null,
      after: { documents: overLimit.map((o) => o.reference) },
    });
  }
  if (side === 'SUPPLIER') {
    await closeInstalments(deps, tx, v, {
      partnerId,
      paymentId: id,
      documentIds: debts.flatMap((d) =>
        d.purchaseDocumentId && shares.some((s) => s.entryId === d.entryId)
          ? [d.purchaseDocumentId]
          : [],
      ),
    });
  }
  return readPayment(tx, ctx, deps.partners, id);
}

export async function reversePayment(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  id: string,
  { reason }: Body<'reverse'>,
) {
  const ctx = inDossier(request);
  const v = await deps.auditIsca.begin(tx, ctx);
  const payment = await readPayment(tx, ctx, deps.partners, id);
  // The portfolio cancels a check, so its status and its money cannot disagree.
  if (payment.instrumentId) throw invalidState('IN_PORTFOLIO');
  const refunds = await tx.payment.count({
    where: { refundOfId: id, treasuryTransactions: { none: { kind: 'REVERSAL' } } },
  });
  if (refunds > 0) throw invalidState('REFUNDED');
  await undoPayment(deps, tx, v, {
    paymentId: id,
    entryKind: 'REVERSAL',
    label: `Annulation ${payment.number}`,
  });
  await recordAudit(tx, request, {
    action: 'treasury.payment.reversed',
    entityType: 'payment',
    entityId: id,
    reason,
    before: { number: payment.number, total: payment.total },
  });
  return readPayment(tx, ctx, deps.partners, id);
}
