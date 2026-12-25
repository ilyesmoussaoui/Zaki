import type { api } from '@zaki/contracts';
import { D, sum, toAmount } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import {
  inDossier,
  type TenantContext,
  type ValidationScope,
} from '../../../platform/kernel/index.js';
import { settleInOrder } from '../domain/allocation.js';
import { invalidField } from '../failures.js';
import type { TreasuryDeps } from '../ports.js';
import { getAccount, portfolioAccount } from '../repository/accounts.js';
import { presentChecks, readCheck } from '../repository/checks.js';
import { dec, newId } from '../repository/convert.js';
import { changeStatus, checkName, getInstrument, refuseStep } from './check-status.js';
import { createPayment } from './create-payment.js';
import { closeInstalments } from './instalments.js';
import { debtsOf, partnerFor, planShares } from './plan-payment.js';
import { recordMovement, type InstrumentRow } from './record-movement.js';
import { undoPayment } from './undo-payment.js';

type Body<K extends keyof typeof api.checks> = (typeof api.checks)[K] extends {
  body: infer B extends z.ZodType;
}
  ? z.output<B>
  : never;

const modeOf = (i: InstrumentRow) => (i.kind === 'EFFET' ? 'DRAFT' : 'CHECK');
/** Until its first refusal, a check counts as paid in the client's account. */
const settlesDebt = (i: InstrumentRow): boolean => i.bouncedCount === 0;

async function bankAccount(tx: TenantTx, v: ValidationScope, id: string | null) {
  if (!id) throw new Error('A deposited check has no bank account');
  const account = await getAccount(tx, v, id);
  if (account.kind !== 'BANK' && account.kind !== 'CCP') {
    throw invalidField('accountId', 'bank_required');
  }
  return account;
}

/** The part of a client's exposure that is still paper. */
const exposure = (
  deps: TreasuryDeps,
  tx: TenantTx,
  v: ValidationScope,
  i: InstrumentRow,
  sign: 1 | -1,
) =>
  deps.partners.ledger.adjustExposure(tx, v, {
    partnerId: i.partnerId,
    side: 'CUSTOMER',
    checksInPortfolio: toAmount(dec(i.amount).times(D(String(sign)))),
  });

const paymentOf = (i: InstrumentRow): string => {
  if (!i.paymentId) throw new Error(`Check ${i.id} has no payment`);
  return i.paymentId;
};

export async function depositChecks(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  body: Body<'deposit'>,
) {
  const ctx = inDossier(request);
  const v = await deps.auditIsca.begin(tx, ctx);
  if (new Set(body.checks.map((c) => c.id)).size !== body.checks.length) {
    throw invalidField('checks', 'duplicate');
  }
  const account = await bankAccount(tx, v, body.accountId);
  if (account.archivedAt) throw invalidField('accountId', 'archived');
  const deposited: InstrumentRow[] = [];
  for (const { id, version } of body.checks) {
    const instrument = await getInstrument(tx, v, id, version);
    deposited.push(
      await changeStatus(deps, tx, v, instrument, {
        to: 'REMIS_EN_BANQUE',
        date: body.date,
        data: { depositAccountId: account.id, depositSlipNo: body.slipNo },
      }),
    );
  }
  return {
    count: deposited.length,
    amount: toAmount(sum(deposited.map((i) => dec(i.amount)))),
    items: await presentChecks(tx, ctx, deps.partners, deposited),
  };
}

export async function clearCheck(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  id: string,
  { version, date }: Body<'clear'>,
) {
  const ctx = inDossier(request);
  const v = await deps.auditIsca.begin(tx, ctx);
  const instrument = await getInstrument(tx, v, id, version);
  await refuseStep(tx, v, instrument, { to: 'ENCAISSE', date });
  if (instrument.direction === 'RECEIVED') {
    const bank = await bankAccount(tx, v, instrument.depositAccountId);
    const money = {
      mode: modeOf(instrument),
      amount: dec(instrument.amount),
      label: `${checkName(instrument)} encaissé`,
      reference: instrument.depositSlipNo,
      instrument,
      partner: await payerOf(deps, tx, instrument),
      date,
    } as const;
    if (settlesDebt(instrument)) {
      const pair = { ...money, kind: 'CHECK_DEPOSIT', transferGroupId: await newId(tx) } as const;
      const account = await portfolioAccount(tx, v);
      await recordMovement(deps, tx, v, { ...pair, account, direction: 'OUT' });
      await recordMovement(deps, tx, v, { ...pair, account: bank, direction: 'IN' });
      await exposure(deps, tx, v, instrument, -1);
    } else {
      await recordMovement(deps, tx, v, {
        ...money,
        kind: 'CUSTOMER_RECEIPT',
        account: bank,
        direction: 'IN',
      });
      await settleAgain(deps, tx, v, instrument);
    }
  }
  await changeStatus(deps, tx, v, instrument, { to: 'ENCAISSE', date });
  return readCheck(tx, ctx, deps.partners, id);
}

const payerOf = async (deps: TreasuryDeps, tx: TenantTx, i: InstrumentRow) => {
  const { id, legalName } = await deps.partners.identity(tx, i.partnerId);
  return { id, name: legalName };
};

/**
 * A check presented again after a refusal has been paid. The refusal had reopened the
 * invoices, so they are settled once more, as far as nothing else has paid them since.
 */
async function settleAgain(
  deps: TreasuryDeps,
  tx: TenantTx,
  v: ValidationScope,
  instrument: InstrumentRow,
): Promise<void> {
  const { ledger } = deps.partners;
  const paymentId = paymentOf(instrument);
  const [first] = await ledger.paymentEntries(tx, v, { paymentIds: [paymentId] });
  const wanted = new Set(first?.matches.map((m) => m.counterpartEntryId));
  const amount = dec(instrument.amount);
  const { entryId } = await ledger.post(tx, v, {
    partnerId: instrument.partnerId,
    side: 'CUSTOMER',
    kind: 'PAYMENT',
    amount: toAmount(amount.neg()),
    date: v.fiscalDate,
    dueDate: null,
    reference: instrument.number,
    label: `${checkName(instrument)} encaissé après représentation`,
    paymentId,
    instrumentId: instrument.id,
  });
  const open = (await debtsOf(deps, tx, v, instrument.partnerId, 'CUSTOMER')).filter((d) =>
    wanted.has(d.entryId),
  );
  const shares = settleInOrder(
    amount,
    open.map((d) => ({ entryId: d.entryId, left: D(d.remaining) })),
  );
  if (shares.length > 0) {
    await ledger.allocate(tx, v, {
      creditEntryId: entryId,
      date: v.fiscalDate,
      to: shares.map((s) => ({ debitEntryId: s.entryId, amount: toAmount(s.amount) })),
    });
  }
}

/**
 * Impayé: the settlement is undone, each invoice is due again on its own date, and the client
 * is flagged. A check that already bounced once has nothing left to undo.
 */
export async function bounceCheck(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  id: string,
  body: Body<'bounce'>,
) {
  const ctx = inDossier(request);
  const v = await deps.auditIsca.begin(tx, ctx);
  const instrument = await getInstrument(tx, v, id, body.version);
  await refuseStep(tx, v, instrument, { to: 'IMPAYE', date: body.date });
  const { partnerId } = instrument;
  const undo = {
    entryKind: 'BOUNCED_CHECK' as const,
    label: `${checkName(instrument)} impayé`,
    instrument,
    date: body.date,
  };
  const fee = body.bankFee === undefined ? undefined : D(body.bankFee);
  if (fee && !instrument.depositAccountId) throw invalidField('bankFee', 'no_bank');

  let reversal;
  if (instrument.status === 'ENDOSSE') {
    // The supplier hands it back first: we owe them again, then the client owes us again.
    await undoPayment(deps, tx, v, { ...undo, paymentId: await endorsementOf(tx, instrument) });
  }
  if (settlesDebt(instrument)) {
    reversal = await undoPayment(deps, tx, v, { ...undo, paymentId: paymentOf(instrument) });
    if (instrument.status === 'REMIS_EN_BANQUE') await exposure(deps, tx, v, instrument, -1);
  }
  if (fee) {
    await recordMovement(deps, tx, v, {
      account: await bankAccount(tx, v, instrument.depositAccountId),
      kind: 'BANK_FEE',
      direction: 'OUT',
      mode: 'BANK_TRANSFER',
      amount: fee,
      label: `Frais de rejet, ${checkName(instrument)}`,
      reference: instrument.number,
      instrument,
      partner: await payerOf(deps, tx, instrument),
      date: body.date,
      fact: true,
    });
  }
  await changeStatus(deps, tx, v, instrument, {
    to: 'IMPAYE',
    date: body.date,
    reason: body.reason,
    bankFee: fee,
    reversal,
    data: { bouncedCount: { increment: 1 } },
  });
  if (instrument.direction === 'RECEIVED') {
    await deps.sales.flagBouncedCheck(tx, v, { partnerId, instrumentId: instrument.id });
  }
  return readCheck(tx, ctx, deps.partners, id);
}

/** The payment that gave this check to a supplier. */
async function endorsementOf(tx: TenantTx, instrument: InstrumentRow): Promise<string> {
  const given = await tx.treasuryTransaction.findFirst({
    where: { instrumentId: instrument.id, kind: 'SUPPLIER_PAYMENT', direction: 'OUT' },
    select: { paymentId: true },
  });
  if (!given?.paymentId) throw new Error(`Check ${instrument.id} was not endorsed`);
  return given.paymentId;
}

export async function endorseCheck(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  id: string,
  body: Body<'endorse'>,
) {
  const ctx = inDossier(request);
  const v = await deps.auditIsca.begin(tx, ctx);
  const before = await getInstrument(tx, v, id, body.version);
  await refuseStep(tx, v, before, { to: 'ENDOSSE' });
  const supplier = await partnerFor(deps, tx, body.supplierId, 'SUPPLIER');
  const amount = dec(before.amount);
  const debts = await debtsOf(deps, tx, v, supplier.id, 'SUPPLIER');
  const shares = planShares(amount, debts, body.allocate);
  const instrument = await changeStatus(deps, tx, v, before, {
    to: 'ENDOSSE',
    data: { endorsedToId: supplier.id },
  });
  const { payment } = await createPayment(deps, tx, v, {
    kind: 'SUPPLIER_PAYMENT',
    partner: supplier,
    account: await portfolioAccount(tx, v),
    mode: modeOf(instrument),
    amount,
    stamp: null,
    reference: instrument.number,
    ruleset: await deps.fiscalDz.rulesetOn(tx, v.fiscalDate),
    label: `${checkName(instrument)} endossé`,
    shares,
    instrument,
  });
  await exposure(deps, tx, v, instrument, -1);
  await closeInstalments(deps, tx, v, {
    partnerId: supplier.id,
    paymentId: payment.id,
    documentIds: debts.flatMap((d) =>
      d.purchaseDocumentId && shares.some((s) => s.entryId === d.entryId)
        ? [d.purchaseDocumentId]
        : [],
    ),
  });
  return readCheck(tx, ctx, deps.partners, id);
}

/** `RESTITUE` hands the paper back, `ANNULE` corrects a typing mistake. The debt comes back. */
export async function withdrawCheck(
  deps: TreasuryDeps,
  tx: TenantTx,
  request: TenantContext,
  id: string,
  change: {
    readonly to: 'RESTITUE' | 'ANNULE';
    readonly version: number;
    readonly date?: string | undefined;
    readonly reason: string;
  },
) {
  const ctx = inDossier(request);
  const v = await deps.auditIsca.begin(tx, ctx);
  const instrument = await getInstrument(tx, v, id, change.version);
  await refuseStep(tx, v, instrument, change);
  let reversal;
  if (settlesDebt(instrument)) {
    reversal = await undoPayment(deps, tx, v, {
      paymentId: paymentOf(instrument),
      entryKind: 'REVERSAL',
      label: `${checkName(instrument)} ${change.to === 'ANNULE' ? 'annulé' : 'restitué'}`,
      instrument,
      date: change.date,
    });
    if (instrument.direction === 'RECEIVED') await exposure(deps, tx, v, instrument, -1);
  }
  await changeStatus(deps, tx, v, instrument, {
    to: change.to,
    date: change.date,
    reason: change.reason,
    reversal,
  });
  return readCheck(tx, ctx, deps.partners, id);
}
