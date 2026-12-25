import {
  Amount,
  AmountField,
  Box,
  Button,
  cx,
  DateField,
  Line,
  Meter,
  Rate,
  SelectField,
  TextField,
} from '@zaki/ui';
import { api, type BodyOf } from '@zaki/contracts';
import { parseDecimalInput } from '@zaki/i18n';
import { useId, type ReactNode, type Ref } from 'react';
import { useApi } from '../api.js';
import { compare, isNegative, isZero, share, subtract } from '../decimal.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import type { SalesDocument } from './documents.js';
import { useT } from './messages.js';

/** What this paper does to the client's credit, before anyone validates it. */
export function CreditBox({
  credit,
  paid,
}: {
  credit: NonNullable<SalesDocument['credit']>;
  /** Paid at once: the debt does not move. */
  paid: boolean;
}) {
  const t = useT();
  const { before } = credit;
  const after = paid ? before.total : credit.exposureAfter;
  const available = before.limit === null ? null : subtract(before.limit, after);
  const over = available !== null && isNegative(available);
  return (
    <Box title={t('credit.title')}>
      {before.limit === null || available === null ? (
        <Line label={t('credit.used')} note={t('credit.unlimited')}>
          <Amount value={after} />
        </Line>
      ) : (
        <>
          <Line label={t(over ? 'credit.over' : 'credit.available')} strong>
            <span className={cx(over && 'text-stamp')}>
              <Amount value={available} />
            </span>
          </Line>
          <div className="mt-1.5 mb-2 [&>div]:h-3">
            <Meter used={share(after, before.limit)} limit={100} label={t('credit.used')} />
          </div>
          <p className="flex flex-wrap justify-between gap-x-3 text-[13px]">
            <span>
              {t('credit.used')} <Amount value={after} />
            </span>
            <span>
              {t('credit.limit')} <Amount value={before.limit} />
            </span>
          </p>
        </>
      )}
      {!isZero(before.checks) && (
        <p className="mt-1 text-label text-ink2">
          {t('credit.checks')} <Amount value={before.checks} />
        </p>
      )}
      <p className={cx('mt-1.5 text-[13px]', credit.hasOverdue ? 'text-stamp' : 'text-ink2')}>
        {credit.hasOverdue ? t('credit.overdue') : paid ? t('credit.unchanged') : null}
      </p>
    </Box>
  );
}

export function TotalsLines({ document }: { document: SalesDocument }) {
  const t = useT();
  const { totals, taxes } = document;
  return (
    <>
      {!isZero(totals.globalDiscount) && (
        <Line label={t('total.discount')}>
          <span>−</span>
          <Amount value={totals.globalDiscount} />
        </Line>
      )}
      <Line label={t('total.ht')}>
        <Amount value={totals.ht} />
      </Line>
      {taxes.map((tax) => (
        <Line
          key={tax.tvaCode}
          label={
            <>
              {t('column.vat')} <Rate value={tax.tvaRate} />
            </>
          }
          note={tax.exemptionReason}
        >
          <Amount value={tax.tvaAmount} />
        </Line>
      ))}
      <Line label={t('total.ttc')} strong ruled>
        <Amount value={totals.ttc} />
      </Line>
    </>
  );
}

export const MODES = [
  'CASH',
  'CHECK',
  'BANK_TRANSFER',
  'CARD',
  'CASH_BANK_DEPOSIT',
  'ON_CREDIT',
] as const;
export type Mode = (typeof MODES)[number];
export const modeOf = (terms: SalesDocument['paymentTerms']): Mode =>
  MODES.find((mode) => mode === terms) ?? 'ON_CREDIT';

const HOLDS: Record<Exclude<Mode, 'ON_CREDIT'>, readonly string[]> = {
  CASH: ['CASHBOX'],
  CHECK: ['CHECK_PORTFOLIO', 'BANK'],
  BANK_TRANSFER: ['BANK', 'CCP'],
  CARD: ['BANK', 'CCP'],
  CASH_BANK_DEPOSIT: ['BANK', 'CCP'],
};

export interface PaymentDraft {
  accountId: string;
  /** Towards the invoice. Null: all of it. */
  amount: string | null;
  /** Cash put on the counter. Only used to work out the change. */
  received: string;
  reference: string;
  bankName: string;
  dueDate: string;
}
export const NO_PAYMENT: PaymentDraft = {
  accountId: '',
  amount: null,
  received: '',
  reference: '',
  bankName: '',
  dueDate: '',
};

/** The money taken with this invoice: what it owes, the stamp duty on cash, the change. */
export function usePayment(document: SalesDocument | null, mode: Mode, draft: PaymentDraft) {
  const { can } = useSession();
  const possible = can(api.payments.receive) && can(api.treasuryAccounts.list);
  const accounts = useApi(api.treasuryAccounts.list, { query: {} }, { enabled: possible });
  const choices =
    mode === 'ON_CREDIT'
      ? []
      : HOLDS[mode].flatMap((kind) =>
          (accounts.data?.items ?? []).filter((item) => item.kind === kind && !item.archived),
        );
  const account = choices.find(({ id }) => id === draft.accountId) ?? choices[0];
  const ttc = document?.totals.ttc ?? '0';
  const amount = draft.amount === null ? ttc : parseDecimalInput(draft.amount);
  const active = possible && mode !== 'ON_CREDIT' && account !== undefined && !isZero(ttc);
  const quote = useApi(
    api.payments.quoteReceipt,
    {
      body: {
        partnerId: document?.clientId ?? '',
        parts: [{ mode: 'CASH', accountId: account?.id ?? '', amount: cents(amount ?? '0') }],
        allocate: 'NONE',
      },
    },
    {
      enabled: active && mode === 'CASH' && amount !== null && !isZero(amount),
      keepPrevious: true,
    },
  );
  const stampDuty = active && mode === 'CASH' ? (quote.data?.stampDuty ?? '0') : '0';
  const due = active && mode === 'CASH' ? (quote.data?.total ?? amount ?? ttc) : (amount ?? ttc);
  const received = draft.received.trim() === '' ? null : parseDecimalInput(draft.received);
  return {
    /** Whether money can be recorded here at all. Otherwise only the terms are chosen. */
    active,
    choices,
    account,
    amount,
    stampDuty,
    due,
    received,
    change: received === null ? null : subtract(received, due),
    /** The whole invoice is settled now. */
    settles: active && amount !== null && compare(amount, ttc) >= 0,
    settled: !quote.isFetching,
  };
}
export type Payment = ReturnType<typeof usePayment>;

/** Payments go no finer than the centime. */
const cents = (value: string): string => value.replace(/(\.\d{2})\d+$/, '$1');

/** What the server must know to record it, or the field that is still missing. */
export function paymentBody(
  mode: Mode,
  draft: PaymentDraft,
  payment: Payment,
):
  { body: BodyPayment | undefined } | { missing: 'amount' | 'received' | 'reference' | 'dueDate' } {
  if (!payment.active || mode === 'ON_CREDIT' || !payment.account) return { body: undefined };
  if (payment.amount === null || isZero(payment.amount) || isNegative(payment.amount)) {
    return { missing: 'amount' };
  }
  if (payment.change !== null && isNegative(payment.change)) return { missing: 'received' };
  if (mode !== 'CASH' && draft.reference.trim() === '') return { missing: 'reference' };
  if (draft.dueDate !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(draft.dueDate)) {
    return { missing: 'dueDate' };
  }
  return {
    body: {
      mode,
      accountId: payment.account.id,
      ...(draft.amount === null ? {} : { amount: cents(payment.amount) }),
      ...(draft.reference.trim() ? { reference: draft.reference.trim() } : {}),
      ...(draft.bankName.trim() ? { bankName: draft.bankName.trim() } : {}),
      ...(draft.dueDate ? { dueDate: draft.dueDate } : {}),
    },
  };
}
type BodyPayment = NonNullable<BodyOf<typeof api.salesDocuments.validate>['payment']>;

export function PaymentBox({
  mode,
  onMode,
  draft,
  onDraft,
  payment,
  missing,
  modesRef,
  children,
}: {
  mode: Mode;
  onMode: (mode: Mode) => void;
  draft: PaymentDraft;
  onDraft: (change: Partial<PaymentDraft>) => void;
  payment: Payment;
  missing: string | null;
  modesRef: Ref<HTMLDivElement>;
  /** The totals, between how it is paid and what is received. */
  children: ReactNode;
}) {
  const t = useT();
  const name = useNames();
  const group = useId();
  const short = payment.change !== null && isNegative(payment.change);
  return (
    <Box title={t('payment.title')}>
      <div
        ref={modesRef}
        role="radiogroup"
        aria-label={t('payment.title')}
        className="mb-3 grid grid-cols-2 border-s border-t border-ink3"
      >
        {MODES.map((item) => (
          <label
            key={item}
            className={cx(
              'flex h-8 cursor-pointer items-center justify-center border-e border-b border-ink3 px-2 text-center text-[13.5px] leading-none has-focus-visible:outline-2 has-focus-visible:-outline-offset-4 has-focus-visible:outline-carbon',
              item === mode
                ? 'bg-ink font-semibold text-sheet has-focus-visible:outline-bl'
                : 'hover:bg-well',
            )}
          >
            <input
              type="radio"
              className="sr-only"
              name={group}
              checked={item === mode}
              onChange={() => {
                onMode(item);
              }}
            />
            {t(`mode.${item}`)}
          </label>
        ))}
      </div>
      {children}
      {payment.active && mode === 'CASH' && (
        <Line label={t('payment.stamp')}>
          <Amount value={payment.stampDuty} />
        </Line>
      )}
      {payment.active && (
        <div className="mt-2 grid gap-2.5 border-t border-rule pt-2.5">
          {payment.choices.length > 1 ? (
            <SelectField
              label={t('payment.account')}
              value={payment.account?.id ?? ''}
              options={payment.choices.map((item) => ({
                value: item.id,
                label: name(item.name, item.nameAr),
              }))}
              onChange={(accountId) => {
                onDraft({ accountId });
              }}
            />
          ) : (
            <p className="text-[13px] text-ink2">
              {payment.account && name(payment.account.name, payment.account.nameAr)}
            </p>
          )}
          {mode === 'CASH' ? (
            <>
              <AmountField
                label={t('payment.received')}
                value={draft.received}
                error={missing === 'received' || short ? t('payment.short') : undefined}
                onChange={(received) => {
                  onDraft({ received });
                }}
              />
              {payment.change !== null && !short && (
                <Line label={t('payment.change')} strong>
                  <Amount value={payment.change} />
                </Line>
              )}
            </>
          ) : (
            <>
              <TextField
                label={t(mode === 'CHECK' ? 'payment.checkNumber' : 'payment.reference')}
                code
                autoComplete="off"
                value={draft.reference}
                error={missing === 'reference' ? t('field.required') : undefined}
                onChange={(event) => {
                  onDraft({ reference: event.target.value });
                }}
              />
              {mode === 'CHECK' && (
                <div className="grid grid-cols-2 gap-2.5">
                  <TextField
                    label={t('payment.bank')}
                    value={draft.bankName}
                    onChange={(event) => {
                      onDraft({ bankName: event.target.value });
                    }}
                  />
                  <DateField
                    label={t('payment.checkDue')}
                    value={draft.dueDate}
                    error={missing === 'dueDate' ? t('field.invalid') : undefined}
                    onChange={(dueDate) => {
                      onDraft({ dueDate });
                    }}
                  />
                </div>
              )}
            </>
          )}
          {draft.amount === null ? (
            <Button
              variant="quiet"
              className="h-auto justify-self-start text-[13px]"
              onClick={() => {
                onDraft({ amount: '' });
              }}
            >
              {t('payment.partial')}
            </Button>
          ) : (
            <AmountField
              label={t('payment.amount')}
              hint={t('payment.amountHint')}
              autoFocus
              value={draft.amount}
              error={missing === 'amount' ? t('field.required') : undefined}
              onChange={(amount) => {
                onDraft({ amount });
              }}
            />
          )}
        </div>
      )}
    </Box>
  );
}
