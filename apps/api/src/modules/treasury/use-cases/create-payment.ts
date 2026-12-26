import type { api, EventPayload } from '@zaki/contracts';
import {
  toAmount,
  ZERO,
  type Decimal,
  type LegalRuleset,
  type StampDuty,
} from '@zaki/fiscal-engine';
import type { $Enums, TenantTx } from '../../../platform/database/index.js';
import type { ValidationScope } from '../../../platform/kernel/index.js';
import type { LegalNumber } from '../../fiscal-dz/index.js';
import type { PartnerIdentity } from '../../partners/index.js';
import type { Share } from '../domain/allocation.js';
import type { TreasuryDeps } from '../ports.js';
import type { AccountRow } from '../repository/accounts.js';
import { isoDate, money, newId, toDb, toDbDate } from '../repository/convert.js';
import {
  recordMovement,
  type ImportedMovement,
  type InstrumentRow,
  type PaymentRow,
  type TransactionRow,
} from './record-movement.js';

/** The kinds of movement that begin with a numbered payment. */
type PaymentKind =
  'CUSTOMER_RECEIPT' | 'CUSTOMER_REFUND' | 'SUPPLIER_PAYMENT' | 'SUPPLIER_REFUND' | 'EXPENSE';

export const RULES = {
  CUSTOMER_RECEIPT: { direction: 'IN', side: 'CUSTOMER', entry: 'PAYMENT' },
  CUSTOMER_REFUND: { direction: 'OUT', side: 'CUSTOMER', entry: 'REFUND' },
  SUPPLIER_PAYMENT: { direction: 'OUT', side: 'SUPPLIER', entry: 'PAYMENT' },
  SUPPLIER_REFUND: { direction: 'IN', side: 'SUPPLIER', entry: 'REFUND' },
  EXPENSE: { direction: 'OUT', side: null, entry: null },
} as const satisfies Record<
  PaymentKind,
  {
    direction: $Enums.TreasuryDirection;
    side: $Enums.LedgerSide | null;
    entry: $Enums.LedgerEntryKind | null;
  }
>;

export interface NewInstrument {
  readonly number: string;
  readonly bankName: string;
  readonly drawerName: string | null;
  readonly drawerRib: string | null;
  readonly issuedOn: string;
  readonly dueDate: string;
  readonly scanFileId: string | null;
}

export interface NewPayment {
  readonly kind: PaymentKind;
  readonly partner: PartnerIdentity | null;
  readonly account: AccountRow;
  readonly mode: api.PaymentMethod;
  readonly amount: Decimal;
  readonly stamp: StampDuty | null;
  readonly stampCredit?: Decimal;
  readonly reference: string | null;
  readonly groupId?: string | null;
  readonly expenseId?: string;
  readonly expense?: EventPayload<'treasury.transaction.recorded.v1'>['expense'];
  readonly refundOfId?: string | null;
  readonly ruleset: LegalRuleset;
  /** Set when a supplier invoice above the legal limit is paid in cash. */
  readonly cashLimitReason?: string | null;
  readonly notes?: string | null;
  readonly label: string;
  /** Debts this payment settles, or for a refund the credits it pays out. */
  readonly shares: readonly Share[];
  readonly newInstrument?: NewInstrument | null;
  /** The BL it was received with. The money waits as an advance for the invoice of that BL. */
  readonly deliveryId?: string | undefined;
  /** Taken on the road: the number, the ids and the hash already exist. */
  readonly imported?: {
    readonly paymentId: string;
    readonly legal: LegalNumber;
    readonly movement: ImportedMovement;
    readonly instrumentId: string | null;
    readonly tourId: string | null;
    readonly salesRepId: string | null;
  };
  /** An endorsed check moves with the payment to the supplier. */
  readonly instrument?: InstrumentRow;
}

export interface CreatedPayment {
  readonly payment: PaymentRow;
  readonly transaction: TransactionRow;
  readonly instrument: InstrumentRow | null;
}

/** Number, payment, ledger, check, movement and stamp duty, in the caller's transaction. */
export async function createPayment(
  deps: TreasuryDeps,
  tx: TenantTx,
  v: ValidationScope,
  p: NewPayment,
): Promise<CreatedPayment> {
  const rule = RULES[p.kind];
  const { fiscalDz, partners } = deps;
  const { imported } = p;
  const legal =
    imported?.legal ??
    (await fiscalDz.allocateNumber(tx, v, {
      documentType: rule.direction === 'IN' ? 'PAYMENT_RECEIPT' : 'PAYMENT_OUT',
      issueDate: v.fiscalDate,
    }));
  const duty = p.stamp?.duty ?? ZERO;
  const payment = await tx.payment.create({
    data: {
      tenantId: v.tenantId,
      dossierId: v.dossierId,
      id: imported?.paymentId ?? (await newId(tx)),
      tourId: imported?.tourId ?? null,
      salesRepId: imported?.salesRepId ?? null,
      direction: rule.direction,
      status: 'VALIDATED',
      number: legal.number,
      seriesId: legal.seriesId,
      numberValue: legal.numberValue,
      groupId: p.groupId ?? null,
      partnerId: p.partner?.id ?? null,
      accountId: p.account.id,
      mode: p.mode,
      paymentDate: toDbDate(v.fiscalDate),
      amount: toDb(p.amount),
      stampBase: toDb(p.stamp?.base ?? ZERO),
      stampTranches: Number.parseInt(p.stamp?.tranches.toFixed(0) ?? '0', 10),
      stampRate: toDb(p.stamp?.rate ?? ZERO),
      stampDutyBeforeCap: toDb(p.stamp?.beforeCap ?? ZERO),
      stampDuty: toDb(duty),
      stampCredit: toDb(p.stampCredit ?? ZERO),
      reference: p.reference,
      expenseId: p.expenseId ?? null,
      refundOfId: p.refundOfId ?? null,
      rulesetId: p.ruleset.id,
      cashThresholdWarned: Boolean(p.cashLimitReason),
      cashThresholdReason: p.cashLimitReason ?? null,
      cashThresholdAckById: p.cashLimitReason ? v.userId : null,
      notes: p.notes ?? null,
      createdById: v.userId,
      validatedById: v.userId,
      validatedAt: v.now,
    },
  });

  let instrument = p.instrument ?? null;
  if (p.newInstrument && p.partner) {
    instrument = await tx.paymentInstrument.create({
      data: {
        tenantId: v.tenantId,
        dossierId: v.dossierId,
        id: imported?.instrumentId ?? (await newId(tx)),
        kind: p.mode === 'DRAFT' ? 'EFFET' : 'CHEQUE',
        direction: rule.direction === 'IN' ? 'RECEIVED' : 'ISSUED',
        partnerId: p.partner.id,
        paymentId: payment.id,
        amount: toDb(p.amount),
        ...p.newInstrument,
        issuedOn: toDbDate(p.newInstrument.issuedOn),
        dueDate: toDbDate(p.newInstrument.dueDate),
        ...(rule.direction === 'OUT' ? { depositAccountId: p.account.id } : {}),
      },
    });
  }

  if (rule.side && p.partner) {
    const isRefund = rule.entry === 'REFUND';
    const { entryId } = await partners.ledger.post(tx, v, {
      partnerId: p.partner.id,
      side: rule.side,
      kind: rule.entry,
      amount: toAmount(isRefund ? p.amount : p.amount.neg()),
      date: v.fiscalDate,
      dueDate: isRefund ? v.fiscalDate : null,
      reference: legal.number,
      label: p.label,
      paymentId: payment.id,
      ...(p.deliveryId === undefined ? {} : { salesDocumentId: p.deliveryId }),
      ...(instrument ? { instrumentId: instrument.id } : {}),
    });
    const { ledger } = partners;
    const date = v.fiscalDate;
    if (isRefund) {
      for (const share of p.shares) {
        const to = [{ debitEntryId: entryId, amount: toAmount(share.amount) }];
        await ledger.allocate(tx, v, { creditEntryId: share.entryId, date, to });
      }
    } else if (p.shares.length > 0) {
      const to = p.shares.map((s) => ({ debitEntryId: s.entryId, amount: toAmount(s.amount) }));
      await ledger.allocate(tx, v, { creditEntryId: entryId, date, to });
    }
  }

  const transaction = await recordMovement(deps, tx, v, {
    account: p.account,
    kind: p.kind,
    direction: rule.direction,
    mode: p.mode,
    amount: p.amount.plus(duty).plus(p.stampCredit ?? ZERO),
    stampDuty: duty,
    label: p.label,
    reference: p.reference,
    payment,
    instrument,
    ruleset: p.ruleset,
    partner: p.partner && { id: p.partner.id, name: p.partner.legalName },
    expense: p.expense ?? null,
    imported: imported?.movement,
  });
  if (duty.gt(0)) await recordStampDuty(deps, tx, v, payment, p.partner);
  return { payment, transaction, instrument };
}

/** One entry per receipt, in the month the cash came in (fiscal-dz.md, section 6.6). */
export async function recordStampDuty(
  deps: TreasuryDeps,
  tx: TenantTx,
  v: ValidationScope,
  payment: PaymentRow,
  partner: PartnerIdentity | null,
): Promise<void> {
  if (!payment.rulesetId || !payment.number) throw new Error('Only a validated receipt has duty');
  await deps.fiscalDz.recordTax(tx, v, [
    {
      kind: 'STAMP_DUTY',
      source: 'PAYMENT',
      sourceId: payment.id,
      sourceLineKey: '-',
      rulesetId: payment.rulesetId,
      tvaCode: null,
      rate: null,
      baseHt: money(payment.amount),
      taxAmount: money(payment.stampDuty),
      taxPointDate: v.fiscalDate,
      document: { number: payment.number, date: isoDate(payment.paymentDate) },
      partner: partner && taxPartner(partner),
    },
  ]);
}

export const taxPartner = (p: PartnerIdentity) => ({
  id: p.id,
  name: p.legalName,
  nif: p.nif,
  rc: p.rc,
  ai: p.ai,
  address: p.address,
  dgiRegistrationNo: p.dgiRegistrationNo,
});
