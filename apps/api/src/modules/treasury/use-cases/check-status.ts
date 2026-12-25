import { publishDomainEvent } from '../../../platform/outbox/index.js';
import type { $Enums, Prisma, TenantTx } from '../../../platform/database/index.js';
import { AppError, type ValidationScope } from '../../../platform/kernel/index.js';
import { mayBecome } from '../domain/instrument.js';
import { invalidField, invalidState, notFound } from '../failures.js';
import type { TreasuryDeps } from '../ports.js';
import { isoDate, money, newId, toDb, toDbDate } from '../repository/convert.js';
import type { Decimal } from '@zaki/fiscal-engine';
import type { InstrumentRow, TransactionRow } from './record-movement.js';

export const checkName = (i: Pick<InstrumentRow, 'kind' | 'number'>): string =>
  `${i.kind === 'EFFET' ? 'Effet' : 'Chèque'} n° ${i.number}`;

/** Reads a check that is about to change. The caller holds the company's chain. */
export async function getInstrument(
  tx: TenantTx,
  v: ValidationScope,
  id: string,
  version: number,
): Promise<InstrumentRow> {
  const row = await tx.paymentInstrument.findFirst({ where: { id, dossierId: v.dossierId } });
  if (!row) throw notFound();
  if (row.version !== version) throw new AppError('resource.version_conflict');
  return row;
}

export interface StatusChange {
  readonly to: $Enums.InstrumentStatus;
  /** The day it happened at the bank. Never in the future or before the previous step. */
  readonly date?: string | undefined;
  readonly reason?: string;
  readonly data?: Prisma.PaymentInstrumentUncheckedUpdateManyInput;
}

export async function refuseStep(
  tx: TenantTx,
  v: ValidationScope,
  instrument: InstrumentRow,
  change: Pick<StatusChange, 'to' | 'date'>,
): Promise<void> {
  if (!mayBecome(instrument, change.to)) throw invalidState(instrument.status);
  if (change.date === undefined) return;
  if (change.date > v.fiscalDate) throw invalidField('date', 'in_future');
  const last = await tx.instrumentEvent.findFirst({
    where: { instrumentId: instrument.id, dossierId: v.dossierId },
    orderBy: { eventDate: 'desc' },
    select: { eventDate: true },
  });
  if (last && change.date < isoDate(last.eventDate)) throw invalidField('date', 'before_last_step');
}

/** Moves the status, and keeps who did it and why. Money and debts are the caller's job. */
export async function changeStatus(
  deps: TreasuryDeps,
  tx: TenantTx,
  v: ValidationScope,
  before: InstrumentRow,
  change: StatusChange & {
    readonly bankFee?: Decimal | undefined;
    readonly reversal?: TransactionRow | undefined;
  },
): Promise<InstrumentRow> {
  await refuseStep(tx, v, before, change);
  const { count } = await tx.paymentInstrument.updateMany({
    where: { id: before.id, dossierId: v.dossierId, version: before.version },
    data: { ...change.data, status: change.to, version: { increment: 1 } },
  });
  if (count !== 1) throw new AppError('resource.version_conflict');
  const instrument = await tx.paymentInstrument.findFirstOrThrow({ where: { id: before.id } });
  await recordInstrumentEvent(deps, tx, v, {
    instrument,
    from: before.status,
    date: change.date ?? v.fiscalDate,
    ...(change.reason ? { reason: change.reason } : {}),
    ...(change.bankFee ? { bankFee: change.bankFee } : {}),
    ...(change.reversal ? { reversal: change.reversal } : {}),
  });
  return instrument;
}

export async function recordInstrumentEvent(
  deps: TreasuryDeps,
  tx: TenantTx,
  v: ValidationScope,
  event: {
    readonly instrument: InstrumentRow;
    readonly from: $Enums.InstrumentStatus | null;
    readonly date: string;
    readonly reason?: string;
    readonly bankFee?: Decimal;
    readonly reversal?: TransactionRow;
  },
): Promise<void> {
  const { instrument: i } = event;
  await tx.instrumentEvent.create({
    data: {
      tenantId: v.tenantId,
      dossierId: v.dossierId,
      id: await newId(tx),
      instrumentId: i.id,
      fromStatus: event.from,
      toStatus: i.status,
      eventDate: toDbDate(event.date),
      reason: event.reason ?? null,
      bankFee: event.bankFee ? toDb(event.bankFee) : null,
      reversalTransactionId: event.reversal?.id ?? null,
      userId: v.userId,
      createdAt: v.now,
    },
  });
  const partner = await deps.partners.identity(tx, i.partnerId);
  await publishDomainEvent(tx, {
    tenantId: v.tenantId,
    dossierId: v.dossierId,
    type: 'treasury.instrument.changed.v1',
    aggregateType: 'payment_instrument',
    aggregateId: i.id,
    payload: {
      date: event.date,
      number: i.number,
      label: checkName(i),
      partnerId: partner.id,
      partnerName: partner.legalName,
      instrumentId: i.id,
      kind: i.kind,
      direction: i.direction,
      fromStatus: event.from,
      toStatus: i.status,
      amount: money(i.amount),
      endorsedToId: i.endorsedToId,
    },
  });
}
