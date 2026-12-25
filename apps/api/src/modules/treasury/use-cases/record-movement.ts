import { D, toAmount, ZERO, type Decimal, type LegalRuleset } from '@zaki/fiscal-engine';
import type { EventPayload, PaymentMethod } from '@zaki/contracts';
import type { $Enums, Prisma, TenantTx } from '../../../platform/database/index.js';
import { AppError, type ValidationScope } from '../../../platform/kernel/index.js';
import { publishDomainEvent } from '../../../platform/outbox/index.js';
import { cashDay, closingIsOverdue } from '../domain/business-day.js';
import { invalidField, invalidState } from '../failures.js';
import type { TreasuryDeps } from '../ports.js';
import { isCashbox, positionOf, type AccountRow } from '../repository/accounts.js';
import { newId, toDb, toDbDate } from '../repository/convert.js';
import { transactionPayload, transactionRecord } from '../repository/transactions.js';

export type PaymentRow = Prisma.PaymentGetPayload<object>;
export type InstrumentRow = Prisma.PaymentInstrumentGetPayload<object>;
export type TransactionRow = Prisma.TreasuryTransactionGetPayload<object>;

export interface Movement {
  readonly account: AccountRow;
  readonly kind: $Enums.TreasuryTransactionKind;
  readonly direction: $Enums.TreasuryDirection;
  readonly mode: PaymentMethod;
  /** Stamp duty included. */
  readonly amount: Decimal;
  readonly stampDuty?: Decimal;
  readonly label: string;
  readonly reference?: string | null;
  readonly payment?: PaymentRow | null;
  readonly instrument?: InstrumentRow | null;
  readonly ruleset?: LegalRuleset | null;
  readonly partner?: { readonly id: string; readonly name: string } | null;
  readonly expense?: EventPayload<'treasury.transaction.recorded.v1'>['expense'];
  readonly transferGroupId?: string;
  readonly reverses?: Pick<TransactionRow, 'id' | 'kind'>;
  /** Bank accounts only, today by default. A cashbox decides its own day. */
  readonly date?: string | undefined;
  /**
   * Something that has already happened, such as a fee the bank took. It is written even when
   * the account runs short, because refusing it would only hide it.
   */
  readonly fact?: true;
  /** The difference found by a closing, written into the day being closed. */
  readonly closingDay?: string;
}

/** The only place that writes `treasury_transactions`. */
export async function recordMovement(
  deps: TreasuryDeps,
  tx: TenantTx,
  v: ValidationScope,
  m: Movement,
): Promise<TransactionRow> {
  if (m.account.archivedAt) throw invalidState('ARCHIVED');
  const position = await positionOf(tx, m.account);
  let date = m.date ?? v.fiscalDate;
  if (date > v.fiscalDate) throw invalidField('date', 'in_future');
  if (m.closingDay) {
    date = m.closingDay;
  } else if (isCashbox(m.account)) {
    await refuseOverdueDay(tx, v, position.oldestOpenDay);
    date = cashDay(v.fiscalDate, position.lastClosedOn);
  }
  const balance =
    m.direction === 'IN' ? position.balance.plus(m.amount) : position.balance.minus(m.amount);
  if (m.direction === 'OUT' && balance.lt(0) && !m.account.allowNegative && !m.fact) {
    throw new AppError('treasury.insufficient_funds', {
      params: { account: m.account.name, available: toAmount(position.balance) },
    });
  }

  const row = {
    tenantId: v.tenantId,
    dossierId: v.dossierId,
    id: await newId(tx),
    accountId: m.account.id,
    kind: m.kind,
    direction: m.direction,
    mode: m.mode,
    amount: toDb(m.amount),
    balanceAfter: toDb(balance),
    transactionDate: toDbDate(date),
    occurredAt: new Date(v.now.getTime()),
    paymentId: m.payment?.id ?? null,
    instrumentId: m.instrument?.id ?? null,
    sessionId: null,
    closingId: null,
    rulesetId: m.ruleset?.id ?? null,
    stampDuty: toDb(m.stampDuty ?? ZERO),
    transferGroupId: m.transferGroupId ?? null,
    reversesId: m.reverses?.id ?? null,
    reference: m.reference ?? null,
    label: m.label,
    createdById: v.userId,
  };
  const entries = m.payment
    ? await deps.partners.ledger.paymentEntries(tx, v, { paymentIds: [m.payment.id] })
    : [];
  const stamp = await deps.auditIsca.append(tx, v, {
    type: 'TREASURY_TRANSACTION',
    id: row.id,
    documentNumber: m.payment?.number ?? null,
    payload: transactionPayload(
      transactionRecord(
        {
          ...row,
          account: m.account,
          payment: m.payment ?? null,
          instrument: m.instrument ?? null,
          ruleset: m.ruleset ?? null,
        },
        entries,
      ),
    ),
  });
  const { occurredAt, chainId, sequenceNo, prevHash, recordHash } = stamp;
  const saved = await tx.treasuryTransaction.create({
    data: { ...row, occurredAt, chainId, sequenceNo, prevHash, recordHash },
  });
  await publishDomainEvent(tx, {
    tenantId: v.tenantId,
    dossierId: v.dossierId,
    type: 'treasury.transaction.recorded.v1',
    aggregateType: 'treasury_transaction',
    aggregateId: saved.id,
    payload: {
      date,
      number: m.payment?.number ?? null,
      label: m.label,
      kind: m.kind,
      reversedKind: m.reverses?.kind ?? null,
      direction: m.direction,
      mode: m.mode,
      amount: toAmount(m.amount),
      stampDuty: toAmount(m.stampDuty ?? ZERO),
      stampCredit: toAmount(m.payment ? D(m.payment.stampCredit.toFixed()) : ZERO),
      account: {
        id: m.account.id,
        kind: m.account.kind,
        code: m.account.code,
        name: m.account.name,
      },
      partnerId: m.partner?.id ?? null,
      partnerName: m.partner?.name ?? null,
      instrumentId: m.instrument?.id ?? null,
      expense: m.expense ?? null,
    },
  });
  return saved;
}

async function refuseOverdueDay(tx: TenantTx, v: ValidationScope, oldestOpenDay: string | null) {
  if (oldestOpenDay === null || oldestOpenDay >= v.fiscalDate) return;
  const { closingGraceTime } = await tx.dossier.findFirstOrThrow({
    where: { id: v.dossierId },
    select: { closingGraceTime: true },
  });
  if (closingIsOverdue({ oldestOpenDay, now: v.now, graceTime: closingGraceTime })) {
    throw new AppError('treasury.closing_overdue', { params: { businessDate: oldestOpenDay } });
  }
}
