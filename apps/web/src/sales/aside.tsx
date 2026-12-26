import { Amount, AmountField, Box, Button, cx, DateField, Line, Rate, TextField } from '@zaki/ui';
import { api, type BodyOf } from '@zaki/contracts';
import { algiersDate, formatAmount, formatDate, parseDecimalInput } from '@zaki/i18n';
import { useId, type ReactNode, type Ref } from 'react';
import { useApi } from '../api.js';
import { compare, isNegative, isZero, subtract, sum } from '../decimal.js';
import { PackagingLines } from '../packaging/index.js';
import { useSession } from '../session.js';
import { CreditMeter } from '../shared/credit-meter.js';
import { useNames } from '../shared/names.js';
import { usePlaces } from '../shared/places.js';
import type { SalesDocument } from './documents.js';
import { typeAmount } from '../shared/type-amount.js';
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
  return (
    <Box title={t('credit.title')}>
      <CreditMeter limit={before.limit} used={after} />
      {credit.hasOverdue && <p className="mt-1 text-[13px] text-stamp">{t('credit.overdue')}</p>}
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
      <PackagingLines items={document.packagingDeposits} />
    </>
  );
}

/** What is left once the money received with the BLs is taken off. */
export const dueOf = (document: SalesDocument): string =>
  subtract(document.owedAmount, sum(document.prepayments.map(({ amount }) => amount)));

/** The receipts written with the BLs. A monthly invoice may have dozens. */
export function PrepaidNote({ document }: { document: SalesDocument }) {
  const t = useT();
  const { prepayments } = document;
  return (
    <span className="block text-label font-normal text-ink2">
      {prepayments.length > 4
        ? t('prepaid.receipts', { count: prepayments.length })
        : prepayments.map(({ number, date, stampDuty }) => (
            <span key={number} className="block">
              {t(isZero(stampDuty) ? 'prepaid.receipt' : 'prepaid.receiptWithStamp', {
                number,
                date: formatDate(date),
                stamp: formatAmount(stampDuty),
              })}
            </span>
          ))}
    </span>
  );
}

/** The money received before this invoice, so that nobody asks for it again. */
export function PrepaidLines({ document }: { document: SalesDocument }) {
  const t = useT();
  const { prepayments } = document;
  if (prepayments.length === 0) return null;
  return (
    <Line label={t('prepaid.title')} note={<PrepaidNote document={document} />}>
      <span>−</span>
      <Amount value={sum(prepayments.map(({ amount }) => amount))} />
    </Line>
  );
}

/** Takes the place of the payment form when the BLs were paid in full. */
export function PrepaidBox({ document }: { document: SalesDocument }) {
  const t = useT();
  return (
    <Box title={t('payment.title')}>
      <TotalsLines document={document} />
      <PrepaidLines document={document} />
      <p className="mt-2 border-t border-rule pt-2 text-[13px]">{t('prepaid.nothing')}</p>
    </Box>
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

export interface PaymentDraft {
  accountId: string;
  /** Towards the invoice. Null: all that is left of it. */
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
  const { placesFor, ready } = usePlaces({ enabled: possible });
  const choices = mode === 'ON_CREDIT' ? [] : placesFor(mode);
  const account = choices.find(({ id }) => id === draft.accountId) ?? choices[0];
  const owed = document ? dueOf(document) : '0';
  const amount = draft.amount === null ? owed : parseDecimalInput(draft.amount);
  const active = possible && mode !== 'ON_CREDIT' && account !== undefined && !isZero(owed);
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
  const due = active && mode === 'CASH' ? (quote.data?.total ?? amount ?? owed) : (amount ?? owed);
  const received = draft.received.trim() === '' ? null : parseDecimalInput(draft.received);
  return {
    /** Whether money can be recorded here at all. Otherwise only the terms are chosen. */
    active,
    /** Money is to be taken, and there is no account to put it in. */
    homeless: possible && ready && mode !== 'ON_CREDIT' && account === undefined,
    choices,
    account,
    amount,
    stampDuty,
    due,
    received,
    change: received === null ? null : subtract(received, due),
    /** The whole invoice is settled now. */
    settles: active && amount !== null && compare(amount, owed) >= 0,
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
  | { body: BodyPayment | undefined }
  | { missing: 'amount' | 'received' | 'reference' | 'bankName' | 'dueDate' } {
  if (!payment.active || mode === 'ON_CREDIT' || !payment.account) return { body: undefined };
  if (payment.amount === null || isZero(payment.amount) || isNegative(payment.amount)) {
    return { missing: 'amount' };
  }
  if (payment.change !== null && isNegative(payment.change)) return { missing: 'received' };
  if (mode !== 'CASH' && draft.reference.trim() === '') return { missing: 'reference' };
  if (draft.dueDate !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(draft.dueDate)) {
    return { missing: 'dueDate' };
  }
  const bankName = draft.bankName.trim();
  // A check kept in the portfolio is followed until the bank pays it. One already handed to the
  // bank is a plain entry on that account.
  const kept = payment.account.drawer;
  if (kept && bankName.length < 2) return { missing: 'bankName' };
  const today = algiersDate(new Date());
  return {
    body: {
      parts: [
        {
          mode,
          amount: cents(payment.amount),
          ...(mode === 'CASH' ? {} : { reference: draft.reference.trim() }),
          ...(kept
            ? { instrument: { bankName, issuedOn: today, dueDate: draft.dueDate || today } }
            : { accountId: payment.account.id }),
        },
      ],
    },
  };
}
type BodyPayment = NonNullable<BodyOf<typeof api.salesDocuments.validate>['payment']>;

/** A label and its field on one line: the counter has little room and no time. */
function Inline({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="grid grid-cols-[1fr_150px] items-center gap-3">
      <label htmlFor={id}>{label}</label>
      {children(id)}
    </div>
  );
}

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
      <div className="contents" onKeyDown={typeAmount}>
        <div
          ref={modesRef}
          role="radiogroup"
          aria-label={t('payment.title')}
          className="mb-2 grid grid-cols-3 border-s border-t border-ink3"
        >
          {MODES.map((item) => (
            <label
              key={item}
              className={cx(
                'flex h-8 cursor-pointer items-center justify-center border-e border-b border-ink3 px-1 text-center text-[13px] leading-none has-focus-visible:outline-2 has-focus-visible:-outline-offset-4 has-focus-visible:outline-carbon',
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
        {payment.homeless && (
          <p role="status" className="mt-2 text-label text-warn">
            {t(mode === 'CASH' ? 'payment.noCashbox' : 'payment.noBank')}
          </p>
        )}
        {payment.active && mode === 'CASH' && (
          <Line label={t('payment.stamp')}>
            <Amount value={payment.stampDuty} />
          </Line>
        )}
        {payment.active && (
          <div className="mt-2 grid gap-1.5 border-t border-rule pt-2">
            {payment.choices.length > 1 ? (
              <Inline label={t('payment.account')}>
                {(id) => (
                  <select
                    id={id}
                    className="h-8 w-full rounded-paper border border-ink3 bg-sheet px-2 text-[14px]"
                    value={payment.account?.id ?? ''}
                    onChange={(event) => {
                      onDraft({ accountId: event.target.value });
                    }}
                  >
                    {payment.choices.map((item) => (
                      <option key={item.id} value={item.id}>
                        {name(item.name, item.nameAr)}
                      </option>
                    ))}
                  </select>
                )}
              </Inline>
            ) : (
              <p className="text-[13px] text-ink2">
                {payment.account && name(payment.account.name, payment.account.nameAr)}
              </p>
            )}
            {mode === 'CASH' ? (
              <>
                <Inline label={t('payment.received')}>
                  {(id) => (
                    <input
                      id={id}
                      dir="ltr"
                      inputMode="decimal"
                      autoComplete="off"
                      aria-invalid={missing === 'received' || short || undefined}
                      className="figure figure-cell h-8 w-full rounded-paper border border-ink bg-sheet px-2 text-[17px] aria-invalid:border-stamp aria-invalid:text-stamp"
                      value={draft.received}
                      onChange={(event) => {
                        onDraft({ received: event.target.value });
                      }}
                    />
                  )}
                </Inline>
                {(missing === 'received' || short) && (
                  <p role="alert" className="text-label text-stamp">
                    {t('payment.short')}
                  </p>
                )}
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
                      error={missing === 'bankName' ? t('field.required') : undefined}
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
      </div>
    </Box>
  );
}
