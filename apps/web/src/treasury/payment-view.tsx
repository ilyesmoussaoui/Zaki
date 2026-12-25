import {
  Amount,
  AmountField,
  Box,
  Button,
  DataTable,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  GoLink,
  InstantText,
  Line,
  LoadingLine,
  NetPanel,
  problemOf,
  Rate,
  SelectField,
  TextAreaField,
  TextField,
  useServerFieldErrors,
  useShortcuts,
  useToast,
  Workspace,
  type Column,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { formatAmount, parseDecimalInput } from '@zaki/i18n';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { useApi } from '../api.js';
import { compare, isPositive, isZero, typing } from '../decimal.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import { usePlaces } from '../shared/places.js';
import { ReasonDialog } from '../shared/reason-dialog.js';
import { Fact, SheetHead } from '../shared/sheet.js';
import { useSureAction } from '../shared/sure.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { PrintAction } from '../shared/printing.js';
import { useT } from './messages.js';
import { METHODS } from './parts.js';
import { CHECKS, EXPENSES, MONEY, PAYMENTS } from './paths.js';

type Payment = Api.Payment;
type Allocation = Payment['allocations'][number];

/** A numbered payment. It never changes; it can be matched to invoices, or undone by another. */
export function PaymentView({ id }: { id: string }) {
  const t = useT();
  const { can } = useSession();
  const toast = useToast();
  const [, navigate] = useLocation();
  const [open, setOpen] = useState<'reverse' | 'refund' | 'limit' | null>(null);
  const payment = useApi(api.payments.get, { params: { id } });
  const reverse = useSureAction(api.payments.reverse, {
    refresh: MONEY,
    onDone: () => {
      toast(t('reverse.done'));
      setOpen(null);
    },
  });
  const allocate = useSureAction(api.payments.allocate, {
    refresh: MONEY,
    onDone: () => {
      toast(t('match.done'));
      setOpen(null);
    },
  });
  useShortcuts([
    {
      combo: 'Escape',
      label: t('action.close'),
      run: () => {
        navigate(PAYMENTS);
      },
    },
  ]);
  if (payment.error) {
    return <ErrorNotice error={payment.error} onRetry={() => void payment.refetch()} />;
  }
  const it = payment.data;
  if (!it) return <LoadingLine active />;
  const incoming = it.direction === 'IN';
  const trade = it.kind === 'CUSTOMER_RECEIPT' || it.kind === 'SUPPLIER_PAYMENT';
  const waits = trade && !it.reversed && isPositive(it.unallocated);
  const mayMatch = waits && can(api.payments.allocate);
  const mayRefund = waits && can(api.payments.refund);
  // A cheque in the drawer is cancelled there.
  const mayReverse = !it.reversed && !it.instrumentId && can(api.payments.reverse);
  const match = (cashLimitReason?: string) => {
    allocate.mutate({
      params: { id },
      body: { allocate: 'OLDEST_FIRST', ...(cashLimitReason ? { cashLimitReason } : {}) },
    });
  };
  const needsReason =
    allocate.error !== null &&
    problemOf(allocate.error).code === 'treasury.cash_limit_reason_required';
  const columns: Column<Allocation>[] = [
    {
      key: 'reference',
      header: t('open.item'),
      share: 2,
      cell: (row) => (row.reference ? <Figure>{row.reference}</Figure> : t('open.opening')),
    },
    {
      key: 'date',
      header: t('column.date'),
      share: 1,
      cell: (row) => <DateText value={row.date} />,
    },
    {
      key: 'amount',
      header: t('open.settled'),
      share: 1.2,
      figure: true,
      cell: (row) => <Amount value={row.amount} />,
    },
  ];
  return (
    <>
      <Workspace
        aside={
          <>
            <Box title={t('payment.amounts')}>
              <Line label={t('pay.credited')}>
                <Amount value={it.amount} />
              </Line>
              {!isZero(it.stampDuty) && (
                <Line
                  label={t('pay.stamp')}
                  note={
                    it.stamp && (
                      <>
                        {t('payment.tranches', { count: it.stamp.tranches })}{' '}
                        <Rate value={it.stamp.rate} />
                      </>
                    )
                  }
                >
                  <Amount value={it.stampDuty} />
                </Line>
              )}
              {!isZero(it.stampCredit) && (
                <Line label={t('payment.stampBack')}>
                  <Amount value={it.stampCredit} />
                </Line>
              )}
              {trade && (
                <Line label={t('pay.advance')} ruled>
                  <Amount value={it.unallocated} />
                </Line>
              )}
            </Box>
            {(mayRefund || mayReverse) && (
              <Box title={t('payment.next')}>
                <div className="grid justify-items-start gap-1">
                  {mayRefund && (
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setOpen('refund');
                      }}
                    >
                      {t('refund.title')}
                    </Button>
                  )}
                  {mayReverse && (
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setOpen('reverse');
                      }}
                    >
                      {t('reverse.title')}
                    </Button>
                  )}
                </div>
              </Box>
            )}
            <NetPanel
              label={t(incoming ? 'payment.received' : 'payment.paid')}
              below={t(isZero(it.stampDuty) ? 'pay.currency' : 'pay.withStamp')}
            >
              {formatAmount(it.total)}
            </NetPanel>
          </>
        }
      >
        <SheetHead
          title={t(`movement.${it.kind}`)}
          state={
            <>
              <Figure className="text-[17px] font-semibold text-ink">{it.number}</Figure>
              <p className="mt-0.5">
                <InstantText value={it.validatedAt} />
                {it.createdBy && (
                  <>
                    , <bdi>{it.createdBy}</bdi>
                  </>
                )}
              </p>
              {it.reversed && (
                <p className="mt-1 w-fit border-2 border-stamp px-2 py-0.5 font-semibold text-stamp">
                  {t('payment.reversed')}
                </p>
              )}
            </>
          }
          party={
            it.partner ? (
              <div className="min-w-0">
                <p className="text-[13px] text-ink2">
                  {t(it.kind.startsWith('CUSTOMER') ? 'party.client' : 'party.supplier')}
                </p>
                <p className="mt-0.5 truncate text-name font-semibold">
                  <bdi>{it.partner.name}</bdi>
                </p>
                <p className="mt-1">
                  <GoLink
                    href={
                      it.kind.startsWith('CUSTOMER')
                        ? `/clients/statements/${it.partner.id}`
                        : `/purchases/suppliers/${it.partner.id}`
                    }
                  >
                    {t('payment.statement')}
                  </GoLink>
                </p>
              </div>
            ) : (
              <div />
            )
          }
          facts={
            <div className="grid w-full max-w-[330px] content-start">
              <Fact label={t('column.date')}>
                <DateText value={it.date} />
              </Fact>
              <Fact label={t('method.label')}>{t(`method.${it.mode}`)}</Fact>
              <Fact label={t('payment.account')}>
                <bdi>{it.accountName}</bdi>
              </Fact>
              {it.reference && (
                <Fact label={t('column.reference')}>
                  <Figure>{it.reference}</Figure>
                </Fact>
              )}
            </div>
          }
        />
        {allocate.error && !needsReason && <ErrorNotice error={allocate.error} />}
        {trade && (
          <div className="px-5">
            <DataTable
              label={t('payment.settles')}
              minWidth={480}
              columns={columns}
              rows={it.allocations}
              rowKey={(row) => row.entryId}
              empty={
                <EmptyState title={t('payment.settlesNone')}>
                  {t(waits ? 'payment.settlesNoneHint' : 'open.noneHint')}
                </EmptyState>
              }
            />
          </div>
        )}
        <div className="mt-auto space-y-1.5 px-5 py-3 text-[13px] text-ink2">
          {it.cashLimitReason && (
            <p className="text-ink">
              {t('payment.limitReason')} <bdi>{it.cashLimitReason}</bdi>
            </p>
          )}
          {it.notes && <p className="text-ink">{it.notes}</p>}
          <p className="flex flex-wrap gap-x-4">
            {it.instrumentId && (
              <GoLink href={`${CHECKS}/${it.instrumentId}`}>{t('check.follow')}</GoLink>
            )}
            {it.expenseId && <GoLink href={EXPENSES}>{t('payment.expense')}</GoLink>}
            {it.refundOfId && (
              <GoLink href={`${PAYMENTS}/${it.refundOfId}`}>{t('refund.origin')}</GoLink>
            )}
          </p>
          <p>
            {t('proof', { number: it.sequenceNo })} <Figure>{it.recordHash.slice(0, 16)}</Figure>{' '}
            <GoLink href="/fiscal/integrity">{t('proof.check')}</GoLink>
          </p>
        </div>
      </Workspace>
      {(it.kind === 'CUSTOMER_RECEIPT' || it.kind === 'CUSTOMER_REFUND') && (
        <PrintAction
          endpoint={api.prints.payment}
          id={id}
          papers={['A5', 'A4', 'THERMAL_80', 'THERMAL_58']}
        />
      )}
      {mayMatch && (
        <PrimaryAction
          busy={allocate.isPending}
          onRun={() => {
            match();
          }}
        >
          {t('match.run')}
        </PrimaryAction>
      )}
      {needsReason && (
        <ReasonDialog
          title={t('pay.limitReason')}
          confirm={t('match.run')}
          busy={allocate.isPending}
          onConfirm={match}
          onClose={() => {
            allocate.reset();
          }}
        >
          <p>{t('warn.overLimitShort')}</p>
        </ReasonDialog>
      )}
      {open === 'reverse' && (
        <ReasonDialog
          title={t('reverse.title')}
          confirm={t('reverse.title')}
          danger
          error={reverse.error}
          busy={reverse.isPending}
          onConfirm={(reason) => {
            reverse.mutate({ params: { id }, body: { reason } });
          }}
          onClose={() => {
            setOpen(null);
          }}
        >
          <p>{t('reverse.text')}</p>
        </ReasonDialog>
      )}
      {open === 'refund' && it.partner && (
        <RefundDialog
          payment={it}
          partnerId={it.partner.id}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
    </>
  );
}

/** Gives an advance back. The stamp duty taken on it follows, in proportion. */
function RefundDialog({
  payment,
  partnerId,
  onClose,
}: {
  payment: Payment;
  partnerId: string;
  onClose: () => void;
}) {
  const t = useT();
  const name = useNames();
  const [, navigate] = useLocation();
  const toClient = payment.kind === 'CUSTOMER_RECEIPT';
  const { placesFor } = usePlaces();
  const [mode, setMode] = useState<(typeof METHODS)[number]>(
    payment.mode === 'CASH' ? 'CASH' : 'BANK_TRANSFER',
  );
  const [placeId, setPlaceId] = useState('');
  const [typed, setTyped] = useState(typing(payment.unallocated));
  const [reference, setReference] = useState('');
  const [why, setWhy] = useState('');
  const [tried, setTried] = useState(false);
  const places = placesFor(mode, { incoming: false });
  const place = places.find(({ id }) => id === placeId) ?? places[0];
  const amount = parseDecimalInput(typed);
  const wrong = {
    amount: amount === null || !isPositive(amount) || compare(amount, payment.unallocated) > 0,
    reference: mode !== 'CASH' && reference.trim() === '',
    why: why.trim().length < 5,
  };
  const refund = useSureAction(api.payments.refund, {
    refresh: MONEY,
    onDone: (made) => {
      navigate(`${PAYMENTS}/${made.id}`);
    },
  });
  const refused = useServerFieldErrors(refund.error);
  return (
    <Dialog
      title={t('refund.title')}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (Object.values(wrong).some(Boolean) || amount === null || !place) return;
        refund.mutate({
          body: {
            side: toClient ? 'CUSTOMER' : 'SUPPLIER',
            partnerId,
            accountId: place.id,
            mode,
            amount,
            ...(reference.trim() ? { reference: reference.trim() } : {}),
            ...(toClient ? { refundOfId: payment.id } : {}),
            reason: why.trim(),
          },
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={refund.isPending}>
            {t('refund.run')}
          </Button>
        </>
      }
    >
      {refund.error && <ErrorNotice error={refund.error} />}
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <AmountField
          label={t('column.amount')}
          autoFocus
          hint={
            <>
              {t('pay.advance')} <Amount value={payment.unallocated} />
            </>
          }
          value={typed}
          error={refused.amount ?? (tried && wrong.amount ? t('field.invalid') : undefined)}
          onChange={setTyped}
        />
        <SelectField
          label={t('method.label')}
          value={mode}
          options={METHODS.filter((value) => value !== 'DRAFT').map((value) => ({
            value,
            label: t(`method.${value}`),
          }))}
          onChange={setMode}
        />
        <SelectField
          label={t(toClient ? 'part.from' : 'part.into')}
          value={place?.id ?? ''}
          options={places.map((item) => ({ value: item.id, label: name(item.name, item.nameAr) }))}
          onChange={setPlaceId}
        />
        {mode !== 'CASH' && (
          <TextField
            label={t('column.reference')}
            code
            maxLength={120}
            value={reference}
            error={
              refused.reference ?? (tried && wrong.reference ? t('field.required') : undefined)
            }
            onChange={(event) => {
              setReference(event.target.value);
            }}
          />
        )}
      </div>
      <TextAreaField
        label={t('field.reason')}
        hint={t('field.reasonHint')}
        rows={2}
        maxLength={500}
        value={why}
        error={tried && wrong.why ? t('field.tooShort', { min: 5 }) : undefined}
        onChange={(event) => {
          setWhy(event.target.value);
        }}
      />
    </Dialog>
  );
}
