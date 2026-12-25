import { platform } from '@zaki/contracts';
import { algiersDate } from '@zaki/i18n';
import {
  Amount,
  AmountField,
  Button,
  CheckField,
  Chip,
  DataTable,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Facts,
  Figure,
  LoadingLine,
  Section,
  SelectField,
  TextField,
  useFormCheck,
  useLocale,
  useToast,
  type Column,
  type Tone,
  DateField,
} from '@zaki/ui';
import { useState } from 'react';
import type { z } from 'zod';
import { can, useAction, useApi } from '../../api.js';
import { useT } from '../../messages.js';
import { ReasonDialog } from '../../reason-dialog.js';
import { useMe } from '../../session.js';
import { RenewalChip } from '../../status.js';

type Subscription = z.output<typeof platform.subscription>;
type Payment = z.output<typeof platform.subscriptionPayment>;

const PAYMENT_TONE: Record<Payment['status'], Tone> = {
  PENDING: 'warn',
  CONFIRMED: 'ok',
  REJECTED: 'bad',
  REFUNDED: 'mute',
};
const REFRESH = [
  platform.subscriptions.list,
  platform.subscriptions.renewals,
  platform.tenants.get,
  platform.tenants.list,
];
const today = () => algiersDate(new Date());

type Open =
  | { kind: 'record' }
  | { kind: 'confirm'; payment: Payment }
  | { kind: 'reject'; payment: Payment }
  | { kind: 'refund'; payment: Payment }
  | { kind: 'cancel' }
  | { kind: 'edit' }
  | { kind: 'create' };

export function SubscriptionTab({ tenant }: { tenant: platform.Tenant }) {
  const t = useT();
  const me = useMe();
  const toast = useToast();
  const { locale } = useLocale();
  const plans = useApi(platform.subscriptions.listPlans, {});
  const [open, setOpen] = useState<Open | null>(null);
  const { data, error, isFetching } = useApi(platform.subscriptions.list, {
    params: { id: tenant.id },
  });
  const close = () => {
    setOpen(null);
  };
  const done = (text: string) => () => {
    close();
    toast(text);
  };
  const reject = useAction(platform.subscriptions.rejectPayment, {
    refresh: REFRESH,
    onDone: done(t('payment.rejected')),
  });
  const refund = useAction(platform.subscriptions.refundPayment, {
    refresh: REFRESH,
    onDone: done(t('payment.refunded')),
  });
  const cancel = useAction(platform.subscriptions.cancel, {
    refresh: REFRESH,
    onDone: done(t('subscription.cancelled')),
  });

  if (error) {
    return (
      <div className="p-7">
        <ErrorNotice error={error} />
      </div>
    );
  }
  if (!data) return <LoadingLine active />;
  const planName = (code: string) => {
    const plan = plans.data?.items.find((item) => item.code === code);
    return plan ? (locale === 'ar' ? plan.nameAr : plan.nameFr) : code;
  };
  const mayBill = can(me, platform.subscriptions.recordPayment) && tenant.status !== 'ARCHIVED';
  const [current, ...earlier] = data.items;

  const columns: Column<Payment>[] = [
    { key: 'paid', header: t('payment.paidOn'), cell: (row) => <DateText value={row.paidOn} /> },
    {
      key: 'period',
      header: t('payment.period'),
      share: 1.9,
      cell: (row) => (
        <Figure>
          <DateText value={row.periodStart} /> – <DateText value={row.periodEnd} />
        </Figure>
      ),
    },
    {
      key: 'method',
      header: t('payment.method'),
      share: 1.8,
      cell: (row) => (
        <>
          {t(`method.${row.method}`)}{' '}
          {row.reference && <Figure className="text-ink2">{row.reference}</Figure>}
        </>
      ),
    },
    {
      key: 'status',
      header: t('tenants.status'),
      share: 1.1,
      cell: (row) => <Chip tone={PAYMENT_TONE[row.status]}>{t(`payment.${row.status}`)}</Chip>,
    },
    {
      key: 'amount',
      header: t('payment.amount'),
      figure: true,
      cell: (row) => <Amount value={row.amount} />,
    },
    ...(mayBill
      ? [
          {
            key: 'actions',
            pinned: true,
            header: <span className="sr-only">{t('actions')}</span>,
            share: 1.7,
            cell: (row: Payment) => (
              <span className="flex justify-end gap-3">
                {row.status === 'PENDING' && (
                  <>
                    <Button
                      variant="quiet"
                      onClick={() => {
                        setOpen({ kind: 'reject', payment: row });
                      }}
                    >
                      {t('payment.reject')}
                    </Button>
                    <Button
                      variant="quiet"
                      className="text-carbon!"
                      onClick={() => {
                        setOpen({ kind: 'confirm', payment: row });
                      }}
                    >
                      {t('payment.confirm')}
                    </Button>
                  </>
                )}
                {row.status === 'CONFIRMED' && (
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setOpen({ kind: 'refund', payment: row });
                    }}
                  >
                    {t('payment.refund')}
                  </Button>
                )}
              </span>
            ),
          },
        ]
      : []),
  ];

  if (!current) {
    return (
      <div className="max-w-[760px] p-7">
        <EmptyState
          title={t('subscription.none')}
          action={
            mayBill && (
              <Button
                variant="primary"
                onClick={() => {
                  setOpen({ kind: 'create' });
                }}
              >
                {t('subscription.create')}
              </Button>
            )
          }
        >
          {t('subscription.noneHint')}
        </EmptyState>
        {open?.kind === 'create' && <CreateDialog tenant={tenant} onClose={close} />}
      </div>
    );
  }

  const live = current.status !== 'CANCELLED' && current.status !== 'EXPIRED';
  return (
    <div className="flex flex-1 flex-wrap">
      <div className="min-w-0 flex-[999_1_640px] px-7 pt-6 pb-10">
        <Section
          title={t('payment.title')}
          hint={t('payment.hint')}
          ruled={false}
          action={
            mayBill &&
            live && (
              <Button
                variant="primary"
                onClick={() => {
                  setOpen({ kind: 'record' });
                }}
              >
                {t('payment.record')}
              </Button>
            )
          }
        >
          <DataTable
            label={t('payment.title')}
            columns={columns}
            rows={current.payments}
            rowKey={(row) => row.id}
            loading={isFetching}
            minWidth={860}
            empty={<EmptyState title={t('payment.empty')}>{t('payment.emptyHint')}</EmptyState>}
          />
        </Section>
        {earlier.length > 0 && (
          <Section title={t('subscription.earlier')}>
            {earlier.map((item) => (
              <p
                key={item.id}
                className="flex flex-wrap justify-between gap-4 border-b border-rule2 py-2.5"
              >
                <span className="font-medium">
                  {planName(item.planCode)}, {t(`cycle.${item.billingCycle}`)}
                </span>
                <Figure>
                  <DateText value={item.startedOn} /> – <DateText value={item.currentPeriodEnd} />
                </Figure>
                <Amount value={item.amountHt} unit />
              </p>
            ))}
          </Section>
        )}
      </div>
      <aside className="min-w-0 flex-[1_1_360px] bg-desk px-7 pt-6 pb-10">
        <div className="mb-3 flex items-start justify-between gap-3">
          <h2 className="text-name">{t('subscription.title')}</h2>
          <RenewalChip renewal={current.renewal} />
        </div>
        <div className="bg-sheet px-4 pt-2 pb-4">
          <Facts
            items={[
              { label: t('subscription.plan'), value: planName(current.planCode) },
              { label: t('subscription.cycle'), value: t(`cycle.${current.billingCycle}`) },
              { label: t('subscription.amount'), value: <Amount value={current.amountHt} unit /> },
              {
                label: t('subscription.period'),
                value: (
                  <Figure>
                    <DateText value={current.currentPeriodStart} /> –{' '}
                    <DateText value={current.currentPeriodEnd} />
                  </Figure>
                ),
              },
              { label: t('subscription.since'), value: <DateText value={current.startedOn} /> },
              { label: t('subscription.grace'), value: t('days', { count: current.graceDays }) },
            ]}
          />
          {current.renewal.state === 'GRACE_EXPIRED' && (
            <p className="mt-3 text-stamp">{t('subscription.graceExpired')}</p>
          )}
        </div>
        {mayBill && live && (
          <div className="mt-3 flex flex-wrap gap-3">
            <Button
              onClick={() => {
                setOpen({ kind: 'edit' });
              }}
            >
              {t('subscription.edit')}
            </Button>
            <Button
              variant="quiet"
              onClick={() => {
                setOpen({ kind: 'cancel' });
              }}
            >
              {t('subscription.cancel')}
            </Button>
          </div>
        )}
      </aside>

      {open?.kind === 'edit' && <EditDialog subscription={current} onClose={close} />}
      {open?.kind === 'record' && <RecordDialog subscription={current} onClose={close} />}
      {open?.kind === 'confirm' && <ConfirmDialog payment={open.payment} onClose={close} />}
      {open?.kind === 'reject' && (
        <ReasonDialog
          title={t('payment.rejectTitle')}
          text={t('payment.rejectText')}
          confirm={t('payment.reject')}
          danger
          busy={reject.isPending}
          error={reject.error}
          onClose={close}
          onConfirm={(reason) => {
            reject.mutate({ params: { id: open.payment.id }, body: { reason } });
          }}
        />
      )}
      {open?.kind === 'refund' && (
        <ReasonDialog
          title={t('payment.refundTitle')}
          text={t('payment.refundText')}
          confirm={t('payment.refund')}
          danger
          busy={refund.isPending}
          error={refund.error}
          onClose={close}
          onConfirm={(reason) => {
            refund.mutate({ params: { id: open.payment.id }, body: { reason } });
          }}
        />
      )}
      {open?.kind === 'cancel' && (
        <ReasonDialog
          title={t('subscription.cancel')}
          text={t('subscription.cancelText')}
          confirm={t('subscription.cancelConfirm')}
          danger
          busy={cancel.isPending}
          error={cancel.error}
          onClose={close}
          onConfirm={(reason) => {
            cancel.mutate({
              params: { id: current.id },
              body: { reason, version: current.version },
            });
          }}
        />
      )}
    </div>
  );
}

const METHODS = platform.subscriptionPayment.shape.method.options;

/** `18000.0000` as a person would type it. The trailing zeros after the comma go, no others. */
const typedAmount = (amount: string): { typed: string; wire: string | null } => {
  const wire = amount.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
  return { typed: wire.replace('.', ','), wire };
};

function RecordDialog({
  subscription,
  onClose,
}: {
  subscription: Subscription;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const [method, setMethod] = useState<Payment['method']>('BANK_TRANSFER');
  const [amount, setAmount] = useState(() => typedAmount(subscription.amountHt));
  const [paidOn, setPaidOn] = useState(today);
  const [period, setPeriod] = useState<'CURRENT' | 'NEXT'>(() =>
    // The very first payment is for the period that has already begun.
    subscription.payments.some(
      (item) =>
        item.periodStart === subscription.currentPeriodStart &&
        (item.status === 'PENDING' || item.status === 'CONFIRMED'),
    )
      ? 'NEXT'
      : 'CURRENT',
  );
  const [reference, setReference] = useState('');
  const [note, setNote] = useState('');
  const form = useFormCheck(platform.subscriptions.recordPayment.body, {
    method,
    amount: amount.wire ?? amount.typed,
    paidOn,
    period,
    reference: reference.trim() || null,
    note: note.trim() || null,
  });
  const record = useAction(platform.subscriptions.recordPayment, {
    refresh: REFRESH,
    onDone: () => {
      onClose();
      toast(t('payment.recorded'));
    },
  });
  return (
    <Dialog
      title={t('payment.record')}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) record.mutate({ params: { id: subscription.id }, body });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={record.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      <p className="text-ink2">{t('payment.recordHint')}</p>
      {record.error && <ErrorNotice error={record.error} />}
      <div className="grid grid-cols-2 gap-4">
        <SelectField
          label={t('payment.method')}
          value={method}
          options={METHODS.map((value) => ({ value, label: t(`method.${value}`) }))}
          onChange={setMethod}
        />
        <AmountField
          label={t('payment.amountDa')}
          value={amount.typed}
          error={form.errors.amount}
          onChange={(typed, wire) => {
            setAmount({ typed, wire });
          }}
        />
        <DateField
          label={t('payment.paidOn')}
          value={paidOn}
          error={form.errors.paidOn}
          onChange={setPaidOn}
        />
        <SelectField
          label={t('payment.period')}
          value={period}
          options={[
            { value: 'NEXT', label: t('payment.periodNext') },
            { value: 'CURRENT', label: t('payment.periodCurrent') },
          ]}
          onChange={setPeriod}
        />
      </div>
      <TextField
        code
        label={t('payment.reference')}
        optional={method === 'CASH'}
        value={reference}
        error={form.errors.reference}
        onChange={(event) => {
          setReference(event.target.value);
        }}
      />
      <TextField
        label={t('payment.note')}
        optional
        value={note}
        onChange={(event) => {
          setNote(event.target.value);
        }}
      />
    </Dialog>
  );
}

function ConfirmDialog({ payment, onClose }: { payment: Payment; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [settlesPeriod, setSettles] = useState(true);
  const confirm = useAction(platform.subscriptions.confirmPayment, {
    refresh: REFRESH,
    onDone: () => {
      onClose();
      toast(t(settlesPeriod ? 'payment.confirmedRenewed' : 'payment.confirmed'));
    },
  });
  return (
    <Dialog
      title={t('payment.confirmTitle')}
      onClose={onClose}
      onSubmit={() => {
        confirm.mutate({ params: { id: payment.id }, body: { settlesPeriod } });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={confirm.isPending}>
            {t('payment.confirm')}
          </Button>
        </>
      }
    >
      {confirm.error && <ErrorNotice error={confirm.error} />}
      <Facts
        items={[
          {
            label: t(`method.${payment.method}`),
            value: payment.reference && <Figure>{payment.reference}</Figure>,
          },
          { label: t('payment.amount'), value: <Amount value={payment.amount} unit /> },
        ]}
      />
      <CheckField
        label={t('payment.settles')}
        hint={t('payment.settlesHint')}
        checked={settlesPeriod}
        onChange={setSettles}
      />
    </Dialog>
  );
}

const CYCLES = platform.billingCycle.options;

function CreateDialog({ tenant, onClose }: { tenant: platform.Tenant; onClose: () => void }) {
  const t = useT();
  const { locale } = useLocale();
  const plans = useApi(platform.subscriptions.listPlans, {});
  const offered = plans.data?.items.filter((plan) => plan.isActive) ?? [];
  const [chosen, setChosen] = useState('');
  const planCode = chosen || (offered.find((plan) => plan.preset === tenant.preset)?.code ?? '');
  const [billingCycle, setCycle] = useState<Subscription['billingCycle']>('MONTHLY');
  const [startsOn, setStartsOn] = useState(today);
  const [amount, setAmount] = useState<{ typed: string; wire: string | null }>({
    typed: '',
    wire: null,
  });
  const price = offered
    .find((plan) => plan.code === planCode)
    ?.prices.find(
      (item) =>
        item.billingCycle === billingCycle &&
        item.validFrom <= startsOn &&
        (item.validTo === null || item.validTo >= startsOn),
    );
  const form = useFormCheck(platform.subscriptions.create.body, {
    planCode,
    billingCycle,
    startsOn,
    ...(amount.typed ? { amountHt: amount.wire ?? amount.typed } : {}),
  });
  const create = useAction(platform.subscriptions.create, { refresh: REFRESH, onDone: onClose });
  return (
    <Dialog
      title={t('subscription.create')}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) create.mutate({ params: { id: tenant.id }, body });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={create.isPending}>
            {t('subscription.create')}
          </Button>
        </>
      }
    >
      {(create.error ?? plans.error) && <ErrorNotice error={create.error ?? plans.error} />}
      <SelectField
        label={t('subscription.plan')}
        value={planCode}
        placeholder=""
        error={form.errors.planCode}
        warning={plans.data && offered.length === 0 ? t('subscription.noPlan') : undefined}
        options={offered.map((plan) => ({
          value: plan.code,
          label: locale === 'ar' ? plan.nameAr : plan.nameFr,
        }))}
        onChange={setChosen}
      />
      <div className="grid grid-cols-2 gap-4">
        <SelectField
          label={t('subscription.cycle')}
          value={billingCycle}
          options={CYCLES.map((value) => ({ value, label: t(`cycle.${value}`) }))}
          onChange={setCycle}
        />
        <DateField
          label={t('subscription.startsOn')}
          value={startsOn}
          error={form.errors.startsOn}
          onChange={setStartsOn}
        />
      </div>
      <AmountField
        label={t('subscription.agreed')}
        optional
        hint={
          price ? (
            <>
              {t('subscription.listPrice')} <Amount value={price.amountHt} unit />
            </>
          ) : undefined
        }
        value={amount.typed}
        error={form.errors.amountHt}
        onChange={(typed, wire) => {
          setAmount({ typed, wire });
        }}
      />
    </Dialog>
  );
}

/** The agreed terms. What the plan gives access to is changed with the modules. */
function EditDialog({
  subscription,
  onClose,
}: {
  subscription: Subscription;
  onClose: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const { locale } = useLocale();
  const plans = useApi(platform.subscriptions.listPlans, {});
  const [planCode, setPlanCode] = useState(subscription.planCode);
  const [amount, setAmount] = useState(() => typedAmount(subscription.amountHt));
  const [grace, setGrace] = useState(String(subscription.graceDays));
  const [reason, setReason] = useState('');
  const form = useFormCheck(platform.subscriptions.update.body, {
    planCode,
    amountHt: amount.wire ?? amount.typed,
    graceDays: /^\d+$/.test(grace) ? Number(grace) : grace,
    reason,
    version: subscription.version,
  });
  const save = useAction(platform.subscriptions.update, {
    refresh: REFRESH,
    onDone: () => {
      onClose();
      toast(t('subscription.saved'));
    },
  });
  return (
    <Dialog
      title={t('subscription.edit')}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) save.mutate({ params: { id: subscription.id }, body });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={save.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      <p className="text-ink2">{t('subscription.editHint')}</p>
      {save.error && <ErrorNotice error={save.error} />}
      <SelectField
        label={t('subscription.plan')}
        value={planCode}
        error={form.errors.planCode}
        options={(plans.data?.items ?? [])
          .filter((item) => item.isActive || item.code === subscription.planCode)
          .map((item) => ({
            value: item.code,
            label: locale === 'ar' ? item.nameAr : item.nameFr,
          }))}
        onChange={setPlanCode}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <AmountField
          label={t('subscription.amount')}
          value={amount.typed}
          error={form.errors.amountHt}
          onChange={(typed, wire) => {
            setAmount({ typed, wire });
          }}
        />
        <TextField
          code
          inputMode="numeric"
          label={t('audit.field.graceDays')}
          value={grace}
          error={form.errors.graceDays}
          onChange={(event) => {
            setGrace(event.target.value.trim());
          }}
        />
      </div>
      <TextField
        label={t('field.reason')}
        hint={t('field.reasonHint')}
        value={reason}
        error={form.errors.reason}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
    </Dialog>
  );
}
