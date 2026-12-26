import {
  D,
  stampDutyFor,
  toAmount,
  ZERO,
  type DailyClosingRecord,
  type StampDuty,
  type TreasuryTransactionRecord,
} from '@zaki/fiscal-engine';
import type { TenantTx } from '../../../platform/database/index.js';
import type { ValidationScope } from '../../../platform/kernel/index.js';
import type { ChainStamp } from '../../audit-isca/index.js';
import { settleInOrder } from '../domain/allocation.js';
import type { VanAnomaly, VanDetails } from '../contract.js';
import type { TreasuryDeps } from '../ports.js';
import { getAccount, positionOf } from '../repository/accounts.js';
import { movementKind } from '../repository/closings.js';
import { toDb, toDbDate } from '../repository/convert.js';
import { recordInstrumentEvent } from './check-status.js';
import { announceClosing, saveClosing } from './closing.js';
import { createPayment, RULES } from './create-payment.js';
import { paymentMode } from './plan-payment.js';
import { recordMovement, type ImportedMovement } from './record-movement.js';
import { undoPayment } from './undo-payment.js';

const isPaymentKind = (kind: string): kind is keyof typeof RULES => kind in RULES;

export async function importTransaction(
  deps: TreasuryDeps,
  tx: TenantTx,
  v: ValidationScope,
  record: TreasuryTransactionRecord,
  stamp: ChainStamp,
  details: VanDetails,
): Promise<{ anomalies: VanAnomaly[] }> {
  const anomalies: VanAnomaly[] = [];
  const account = await getAccount(tx, v, record.account.id);
  const kind = movementKind.parse(record.kind);
  const mode = paymentMode(record.method);
  const amount = D(record.amount);
  const imported: ImportedMovement = {
    id: record.id,
    date: record.transactionDate,
    balanceAfter: record.balanceAfter === null ? null : toAmount(record.balanceAfter),
    settles: record.allocations.map((a) => ({ ...a, amount: toAmount(a.amount) })),
    stamp,
  };
  if (record.balanceAfter !== null) {
    const { balance } = await positionOf(tx, account);
    const expected = record.direction === 'IN' ? balance.plus(amount) : balance.minus(amount);
    if (!expected.eq(record.balanceAfter)) {
      anomalies.push({
        code: 'BALANCE_DIFFERS',
        expected: toAmount(expected),
        found: toAmount(record.balanceAfter),
      });
    }
  }

  if (kind === 'REVERSAL' && record.payment) {
    await undoPayment(deps, tx, v, {
      paymentId: record.payment.id,
      entryKind: 'REVERSAL',
      label: record.label,
      imported,
    });
    return { anomalies };
  }
  if (!isPaymentKind(kind) || !record.payment) {
    await recordMovement(deps, tx, v, {
      account,
      kind,
      direction: record.direction,
      mode,
      amount,
      label: record.label,
      reference: record.reference,
      imported,
      ...(record.transferGroupId ? { transferGroupId: record.transferGroupId } : {}),
    });
    return { anomalies };
  }

  const { payment } = record;
  const { number } = details;
  if (!number) throw new Error(`Van payment ${payment.number} came without its number`);
  const ruleset = await deps.fiscalDz.rulesetOn(tx, v.fiscalDate);
  if (record.ruleset?.contentSha256 !== ruleset.contentSha256) {
    anomalies.push({
      code: 'RULESET_DIFFERS',
      expected: `${ruleset.code} v${ruleset.version}`,
      found: record.ruleset ? `${record.ruleset.code} v${record.ruleset.version}` : '-',
    });
  }
  const received = record.direction === 'IN';
  const stampDuty: StampDuty | null = received
    ? {
        base: D(payment.stampBase),
        tranches: D(String(payment.stampTranches)),
        rate: D(payment.stampRate),
        beforeCap: D(payment.stampDutyBeforeCap),
        duty: D(payment.stampDuty),
      }
    : null;
  const ours = received ? stampDutyFor(ruleset, mode, payment.amount).duty : ZERO;
  if (!ours.eq(payment.stampDuty)) {
    const found = toAmount(payment.stampDuty);
    anomalies.push({ code: 'STAMP_DIFFERS', expected: toAmount(ours), found });
  }

  const partner = payment.partnerId ? await deps.partners.identity(tx, payment.partnerId) : null;
  const shares = await sharesOf(deps, tx, v, record, details, anomalies);
  const expense = await importExpense(tx, v, record, details);
  const created = await createPayment(deps, tx, v, {
    kind,
    partner,
    account,
    mode,
    amount: D(payment.amount),
    stamp: stampDuty,
    stampCredit: D(payment.stampCredit),
    reference: record.reference,
    groupId: payment.groupId,
    refundOfId: payment.refundOfId,
    cashLimitReason: payment.cashLimitReason,
    ...(expense && payment.expenseId ? { expenseId: payment.expenseId, expense } : {}),
    ruleset,
    label: record.label,
    shares,
    deliveryId: details.deliveryId,
    newInstrument:
      record.instrument && details.check
        ? {
            number: record.instrument.number,
            bankName: record.instrument.bankName,
            dueDate: record.instrument.dueDate,
            scanFileId: null,
            ...details.check,
          }
        : null,
    imported: {
      paymentId: payment.id,
      legal: await deps.fiscalDz.importNumber(tx, v, {
        documentType: received ? 'PAYMENT_RECEIPT' : 'PAYMENT_OUT',
        seriesCode: number.seriesCode,
        issueDate: payment.date,
        numberValue: number.value,
      }),
      movement: imported,
      instrumentId: record.instrument?.id ?? null,
      tourId: details.tourId,
      salesRepId: details.salesRepId,
    },
  });
  if (created.instrument && partner) {
    const { instrument } = created;
    await recordInstrumentEvent(deps, tx, v, { instrument, from: null, date: v.fiscalDate });
    await deps.partners.ledger.adjustExposure(tx, v, {
      partnerId: partner.id,
      side: 'CUSTOMER',
      checksInPortfolio: toAmount(payment.amount),
    });
  }
  return { anomalies };
}

/** Settles the invoices the client chose, as far as nobody else has paid them meanwhile. */
async function sharesOf(
  deps: TreasuryDeps,
  tx: TenantTx,
  v: ValidationScope,
  record: TreasuryTransactionRecord,
  details: VanDetails,
  anomalies: VanAnomaly[],
) {
  const partnerId = record.payment?.partnerId;
  if (record.kind !== 'CUSTOMER_RECEIPT' || !partnerId || details.settles.length === 0) return [];
  const open = await deps.partners.ledger.openItems(tx, v, {
    partnerId,
    side: 'CUSTOMER',
    documentIds: details.settles.map((s) => s.salesDocumentId),
  });
  let wanted = ZERO;
  let settled = ZERO;
  const shares = details.settles.flatMap((s) => {
    wanted = wanted.plus(s.amount);
    const debts = open.filter((i) => i.salesDocumentId === s.salesDocumentId);
    const mine = settleInOrder(
      D(s.amount),
      debts.map((d) => ({ entryId: d.entryId, left: D(d.remaining) })),
    );
    settled = mine.reduce((total, m) => total.plus(m.amount), settled);
    return mine;
  });
  if (settled.lt(wanted)) {
    anomalies.push({ code: 'PARTLY_UNALLOCATED', amount: toAmount(wanted.minus(settled)) });
  }
  return shares;
}

async function importExpense(
  tx: TenantTx,
  v: ValidationScope,
  record: TreasuryTransactionRecord,
  { expense, tourId }: VanDetails,
) {
  const id = record.payment?.expenseId;
  if (!expense || !id) return null;
  const category = await tx.expenseCategory.findFirstOrThrow({ where: { id: expense.categoryId } });
  await tx.expense.create({
    data: {
      tenantId: v.tenantId,
      dossierId: v.dossierId,
      id,
      categoryId: category.id,
      tourId,
      expenseDate: toDbDate(v.fiscalDate),
      label: record.label,
      amountHt: toDb(D(expense.amountHt)),
      tvaCode: expense.tvaCode,
      tvaAmount: toDb(D(expense.tvaAmount)),
      // Deducting needs the supplier's invoice, which is checked in the office.
      isTvaDeductible: false,
      amountTtc: toDb(D(expense.amountHt).plus(expense.tvaAmount)),
      status: 'VALIDATED',
      createdById: v.userId,
      validatedAt: v.now,
    },
  });
  return {
    accountCode: category.glAccountCode,
    ht: toAmount(expense.amountHt),
    tvaDeductible: toAmount('0'),
    tvaNonDeductible: toAmount(expense.tvaAmount),
  };
}

export async function importClosing(
  tx: TenantTx,
  v: ValidationScope,
  record: DailyClosingRecord,
  stamp: ChainStamp,
): Promise<{ anomalies: VanAnomaly[] }> {
  const account = await getAccount(tx, v, record.account.id);
  const { balance } = await positionOf(tx, account);
  await saveClosing(tx, record, stamp);
  await tx.treasuryTransaction.updateMany({
    where: {
      accountId: account.id,
      dossierId: v.dossierId,
      closingId: null,
      transactionDate: { lte: toDbDate(record.businessDate) },
    },
    data: { closingId: record.id },
  });
  await announceClosing(tx, record, account.name);
  return {
    anomalies: balance.eq(record.countedBalance)
      ? []
      : [
          {
            code: 'BALANCE_DIFFERS',
            expected: toAmount(balance),
            found: toAmount(record.countedBalance),
          },
        ],
  };
}
