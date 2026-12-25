import {
  Amount,
  AmountField,
  Button,
  Chip,
  DateField,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  problemOf,
  Segmented,
  SelectField,
  TextAreaField,
  TextField,
  useServerFieldErrors,
  useToast,
  type Column,
} from '@zaki/ui';
import { api, type ResponseOf } from '@zaki/contracts';
import { algiersDate, parseDecimalInput } from '@zaki/i18n';
import { useInfiniteQuery } from '@tanstack/react-query';
import { keyOf } from '@zaki/ui/data';
import { useState } from 'react';
import { call, useAction, useApi } from '../api.js';
import {
  add,
  compare,
  isPositive,
  isZero,
  quotient,
  round,
  subtract,
  sum,
  typing,
} from '../decimal.js';
import { SupplierPicker } from '../pickers/index.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { usePlaces } from '../shared/places.js';
import { useSureAction } from '../shared/sure.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import {
  newPart,
  partBody,
  PartFields,
  placeOf,
  type PartDraft,
  type PartErrors,
} from './parts.js';
import { MONEY, SCHEDULE } from './paths.js';
import { PaymentTabs } from './payment-tabs.js';

type Planned = ResponseOf<typeof api.paymentSchedules.list>['items'][number];
type Status = Planned['status'];

/** What will have to be paid to suppliers, and when. */
export function Schedule() {
  const t = useT();
  const { can } = useSession();
  const [status, setStatus] = useState<Status>('PLANNED');
  const [open, setOpen] = useState<{ pay: Planned } | { cancel: Planned } | 'new' | null>(null);
  const query = { status };
  const pages = useInfiniteQuery({
    queryKey: [...keyOf(api.paymentSchedules.list, { query }), 'pages'],
    queryFn: ({ pageParam, signal }) =>
      call(
        api.paymentSchedules.list,
        { query: { ...query, ...(pageParam ? { cursor: pageParam } : {}) } },
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
  });
  const [head] = pages.data?.pages ?? [];
  const mayPay = can(api.paymentSchedules.pay);
  const manages = can(api.paymentSchedules.cancel);
  const columns: Column<Planned>[] = [
    {
      key: 'due',
      header: t('open.due'),
      share: 1.9,
      cell: (row) => (
        <span className="flex items-center gap-2">
          <DateText value={row.dueDate} />
          {row.status === 'PLANNED' && row.overdueDays > 0 && (
            <Chip tone="bad">{t('open.late', { count: row.overdueDays })}</Chip>
          )}
        </span>
      ),
    },
    {
      key: 'supplier',
      header: t('party.supplier'),
      share: 2.6,
      cell: (row) => <bdi>{row.partner.name}</bdi>,
    },
    {
      key: 'invoice',
      header: t('open.item'),
      share: 1.5,
      cell: (row) =>
        row.documentReference ? (
          <Figure>{row.documentReference}</Figure>
        ) : (
          <span className="text-ink2">{t('schedule.free')}</span>
        ),
    },
    {
      key: 'mode',
      header: t('method.label'),
      share: 1,
      cell: (row) => row.mode && t(`method.${row.mode}`),
    },
    {
      key: 'amount',
      header: t('column.amount'),
      share: 1.3,
      figure: true,
      cell: (row) => <Amount value={row.amount} className="font-semibold" />,
    },
    ...(status === 'PLANNED' && (mayPay || manages)
      ? [
          {
            key: 'actions',
            header: '',
            share: 1.7,
            pinned: true,
            cell: (row: Planned) => (
              <span className="flex justify-end gap-3">
                {mayPay && (
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setOpen({ pay: row });
                    }}
                  >
                    {t('schedule.pay')}
                  </Button>
                )}
                {manages && (
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setOpen({ cancel: row });
                    }}
                  >
                    {t('schedule.cancel')}
                  </Button>
                )}
              </span>
            ),
          },
        ]
      : []),
  ];
  const close = () => {
    setOpen(null);
  };
  return (
    <LedgerPage
      title={t('payment.title')}
      action={<PaymentTabs current={SCHEDULE} />}
      filters={
        <>
          <Segmented<Status>
            label={t('payment.state')}
            value={status}
            options={(['PLANNED', 'PAID', 'CANCELLED'] as const).map((value) => ({
              value,
              label: t(`schedule.${value}`),
            }))}
            onChange={setStatus}
          />
          {status === 'PLANNED' && head && (
            <p className="ms-auto flex flex-wrap gap-x-6">
              <span>
                {t('schedule.total')} <Amount value={head.total} className="font-semibold" />
              </span>
              {!isZero(head.overdue) && (
                <span className="text-stamp">
                  {t('schedule.overdue')} <Amount value={head.overdue} className="font-semibold" />
                </span>
              )}
            </p>
          )}
        </>
      }
    >
      <PagedTable
        pages={{ ...pages, items: pages.data?.pages.flatMap(({ items }) => items) }}
        minWidth={940}
        label={t('schedule.title')}
        columns={columns}
        rowKey={(row) => row.id}
        empty={<EmptyState title={t('schedule.none')}>{t('schedule.noneHint')}</EmptyState>}
      />
      {can(api.paymentSchedules.create) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            setOpen('new');
          }}
        >
          {t('schedule.new')}
        </PrimaryAction>
      )}
      {open === 'new' && <PlanDialog onClose={close} />}
      {open !== null && open !== 'new' && 'pay' in open && (
        <PayDialog planned={open.pay} onClose={close} />
      )}
      {open !== null && open !== 'new' && 'cancel' in open && (
        <CancelDialog planned={open.cancel} onClose={close} />
      )}
    </LedgerPage>
  );
}

function CancelDialog({ planned, onClose }: { planned: Planned; onClose: () => void }) {
  const t = useT();
  const cancel = useAction(api.paymentSchedules.cancel, {
    refresh: [api.paymentSchedules.list],
    onDone: onClose,
  });
  return (
    <ConfirmDialog
      title={t('schedule.cancelTitle')}
      confirm={t('schedule.cancelRun')}
      danger
      error={cancel.error}
      busy={cancel.isPending}
      onConfirm={() => {
        cancel.mutate({ params: { id: planned.id }, body: { version: planned.version } });
      }}
      onClose={onClose}
    >
      <p>
        <bdi>{planned.partner.name}</bdi>, <DateText value={planned.dueDate} />,{' '}
        <Amount value={planned.amount} unit />
      </p>
      <p>{t('schedule.cancelHint')}</p>
    </ConfirmDialog>
  );
}

/** Pays one planned instalment. Its amount was agreed before; only the way is left to choose. */
function PayDialog({ planned, onClose }: { planned: Planned; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const places = usePlaces();
  const [draft, setDraft] = useState<PartDraft>({
    ...newPart(planned.mode ?? 'BANK_TRANSFER'),
    placeId: planned.accountId ?? '',
    amount: typing(planned.amount),
  });
  const [errors, setErrors] = useState<PartErrors>({});
  const [reason, setReason] = useState('');
  const [short, setShort] = useState(false);
  const pay = useSureAction(api.paymentSchedules.pay, {
    refresh: MONEY,
    onDone: ({ payment }) => {
      toast(t('schedule.paid', { number: payment.number }));
      onClose();
    },
  });
  const needsReason =
    pay.error !== null && problemOf(pay.error).code === 'treasury.cash_limit_reason_required';
  return (
    <Dialog
      title={t('schedule.payTitle')}
      onClose={onClose}
      onSubmit={() => {
        const made = partBody(draft, {
          place: placeOf(draft, places.placesFor(draft.mode, { incoming: false })),
          follows: places.followsCheques,
          incoming: false,
          today: algiersDate(new Date()),
          amount: planned.amount,
        });
        if ('missing' in made) {
          setErrors(Object.fromEntries(made.missing.map((key) => [key, t('field.required')])));
          return;
        }
        if (needsReason && reason.trim().length < 5) {
          setShort(true);
          return;
        }
        const { amount: _, tendered: __, ...part } = made.part;
        pay.mutate({
          params: { id: planned.id },
          body: {
            ...part,
            version: planned.version,
            ...(needsReason ? { cashLimitReason: reason.trim() } : {}),
          },
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={pay.isPending}>
            {t('pay.runPay')}
          </Button>
        </>
      }
    >
      {pay.error && <ErrorNotice error={pay.error} />}
      <p className="flex items-baseline justify-between gap-4">
        <span>
          <bdi className="font-semibold">{planned.partner.name}</bdi>{' '}
          {planned.documentReference && <Figure>{planned.documentReference}</Figure>}
        </span>
        <Amount value={planned.amount} unit className="text-[19px] font-semibold" />
      </p>
      <PartFields
        draft={draft}
        places={places}
        incoming={false}
        errors={errors}
        fixedAmount
        onChange={(change) => {
          setDraft({ ...draft, ...change });
          setErrors({});
        }}
      />
      {needsReason && (
        <TextAreaField
          label={t('pay.limitReason')}
          rows={2}
          autoFocus
          maxLength={500}
          value={reason}
          error={short ? t('field.tooShort', { min: 5 }) : undefined}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
      )}
    </Dialog>
  );
}

const monthsAfter = (date: string, months: number): string => {
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number);
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month - 1 + months, Math.min(day, last)))
    .toISOString()
    .slice(0, 10);
};
interface Instalment {
  readonly dueDate: string;
  readonly amount: string;
}
/** Equal parts to the centime; the last one takes what the division leaves. */
function shareOut(total: string, count: number, from: string): Instalment[] {
  const part = round(quotient(total, String(count)), 2);
  return Array.from({ length: count }, (_, index) => ({
    dueDate: monthsAfter(from, index),
    amount: typing(
      index === count - 1
        ? subtract(total, sum(Array.from({ length: count - 1 }, () => part)))
        : part,
    ),
  }));
}

/** Splits an invoice into dates, or plans a payment without one. */
function PlanDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const today = algiersDate(new Date());
  const [supplier, setSupplier] = useState<{ id: string; name: string } | null>(null);
  const [entry, setEntry] = useState('');
  const [parts, setParts] = useState<readonly Instalment[]>([{ dueDate: '', amount: '' }]);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const owed = useApi(
    api.payments.openItems,
    { query: { partnerId: supplier?.id ?? '', side: 'SUPPLIER' } },
    { enabled: supplier !== null },
  );
  const items = owed.data?.items.filter(({ documentId }) => documentId !== null) ?? [];
  const item = items.find(({ entryId }) => entryId === entry);
  const plan = useSureAction(api.paymentSchedules.create, {
    refresh: [api.paymentSchedules.list],
    onDone: ({ items: made }) => {
      toast(t('schedule.made', { count: made.length }));
      onClose();
    },
  });
  const refused = useServerFieldErrors(plan.error);
  const amounts = parts.map((part) => parseDecimalInput(part.amount));
  const total = amounts.reduce<string>((all, amount) => add(all, amount ?? '0'), '0');
  const over = item !== undefined && compare(total, item.left) > 0;
  const change = (index: number, next: Partial<Instalment>) => {
    setParts(parts.map((part, at) => (at === index ? { ...part, ...next } : part)));
  };
  const spread = (count: number) => {
    const whole = item?.left ?? (isPositive(total) ? total : null);
    const from = parts[0]?.dueDate.match(/^\d{4}-/) ? parts[0].dueDate : (item?.dueDate ?? today);
    setParts(
      whole
        ? shareOut(whole, count, from)
        : Array.from({ length: count }, (_, at) => parts[at] ?? { dueDate: '', amount: '' }),
    );
  };
  return (
    <Dialog
      title={t('schedule.new')}
      wide
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        const instalments = parts.flatMap((part, index) => {
          const amount = amounts[index];
          return amount && isPositive(amount) && /^\d{4}-\d{2}-\d{2}$/.test(part.dueDate)
            ? [{ dueDate: part.dueDate, amount, ...(note.trim() ? { note: note.trim() } : {}) }]
            : [];
        });
        if (!supplier || over || instalments.length < parts.length) return;
        plan.mutate({
          body: {
            partnerId: supplier.id,
            ...(item?.documentId ? { purchaseDocumentId: item.documentId } : {}),
            instalments,
          },
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          {supplier && (
            <Button type="submit" variant="primary" busy={plan.isPending}>
              {t('action.save')}
            </Button>
          )}
        </>
      }
    >
      {plan.error && <ErrorNotice error={plan.error} />}
      {supplier ? (
        <p className="flex items-baseline justify-between gap-4">
          <bdi className="text-name font-semibold">{supplier.name}</bdi>
          <Button
            variant="quiet"
            onClick={() => {
              setSupplier(null);
              setEntry('');
            }}
          >
            {t('schedule.otherSupplier')}
          </Button>
        </p>
      ) : (
        <div className="min-h-[320px]">
          <SupplierPicker
            onChoose={(chosen) => {
              setSupplier({ id: chosen.id, name: chosen.legalName });
            }}
          />
        </div>
      )}
      {supplier && (
        <>
          <div className="grid grid-cols-2 gap-4">
            <SelectField
              label={t('open.item')}
              value={entry || 'NONE'}
              options={[
                { value: 'NONE', label: t('schedule.free') },
                ...items.map((debt) => ({ value: debt.entryId, label: debt.reference ?? '–' })),
              ]}
              hint={
                item && (
                  <>
                    {t('open.left')} <Amount value={item.left} />
                  </>
                )
              }
              error={refused.purchaseDocumentId}
              onChange={(value) => {
                setEntry(value);
                const debt = items.find(({ entryId }) => entryId === value);
                if (debt) setParts(shareOut(debt.left, parts.length, debt.dueDate ?? today));
              }}
            />
            <SelectField
              label={t('schedule.count')}
              value={String(parts.length)}
              options={Array.from({ length: 12 }, (_, index) => ({
                value: String(index + 1),
                label: String(index + 1),
              }))}
              onChange={(value) => {
                spread(Number(value));
              }}
            />
          </div>
          <div className="max-h-[34vh] overflow-y-auto">
            <div className="grid grid-cols-2 gap-x-4 gap-y-2 pe-1">
              {parts.map((part, index) => (
                <div key={index} className="contents">
                  <DateField
                    label={t('schedule.date', { number: index + 1 })}
                    value={part.dueDate}
                    error={
                      tried && !/^\d{4}-\d{2}-\d{2}$/.test(part.dueDate)
                        ? t('field.required')
                        : undefined
                    }
                    onChange={(dueDate) => {
                      change(index, { dueDate });
                    }}
                  />
                  <AmountField
                    label={t('column.amount')}
                    value={part.amount}
                    error={
                      tried && !(amounts[index] && isPositive(amounts[index]))
                        ? t('field.required')
                        : undefined
                    }
                    onChange={(amount) => {
                      change(index, { amount });
                    }}
                  />
                </div>
              ))}
            </div>
          </div>
          <p
            role={over ? 'alert' : undefined}
            className={`flex justify-between border-t border-ink pt-2 font-semibold ${over ? 'text-stamp' : ''}`}
          >
            {t(over ? 'schedule.over' : 'schedule.sum')}
            <Amount value={total} />
          </p>
          <TextField
            label={t('schedule.note')}
            optional
            maxLength={500}
            value={note}
            onChange={(event) => {
              setNote(event.target.value);
            }}
          />
        </>
      )}
    </Dialog>
  );
}
