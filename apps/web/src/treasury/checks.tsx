import {
  Amount,
  AmountField,
  Box,
  Button,
  Chip,
  cx,
  DateField,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  GoLink,
  InstantText,
  Lanes,
  Line,
  Link,
  LoadingLine,
  NetPanel,
  SelectField,
  Segmented,
  TextAreaField,
  TextField,
  useServerFieldErrors,
  useShortcuts,
  useToast,
  Workspace,
  type Lane,
  type Tone,
} from '@zaki/ui';
import { api, type api as Api, type ResponseOf } from '@zaki/contracts';
import { algiersDate, formatAmount, parseDecimalInput } from '@zaki/i18n';
import { useState, type ReactNode } from 'react';
import { useLocation, useRoute } from 'wouter';
import { useApi, useApiPages } from '../api.js';
import { isPositive, sum } from '../decimal.js';
import { SupplierPicker } from '../pickers/index.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import { usePlaces } from '../shared/places.js';
import { ReasonDialog } from '../shared/reason-dialog.js';
import { Fact, SheetHead } from '../shared/sheet.js';
import { useSureAction } from '../shared/sure.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import { CHECKS, MONEY, PAYMENTS } from './paths.js';

type Check = Api.Check;
type Detail = ResponseOf<typeof api.checks.get>;
type Status = Api.InstrumentStatus;
type Direction = Check['direction'];

export function Checks() {
  const [, params] = useRoute(`${CHECKS}/:id`);
  return params ? <CheckPage key={params.id} id={params.id} /> : <Portfolio />;
}

const TONES: Record<Status, Tone> = {
  RECU: 'sel',
  REMIS_EN_BANQUE: 'warn',
  ENCAISSE: 'ok',
  IMPAYE: 'bad',
  RESTITUE: 'mute',
  ENDOSSE: 'mute',
  ANNULE: 'mute',
};
const LANES: Record<Direction, readonly Status[]> = {
  RECEIVED: ['RECU', 'REMIS_EN_BANQUE', 'IMPAYE', 'ENCAISSE'],
  ISSUED: ['RECU', 'IMPAYE', 'ENCAISSE'],
};
const OTHERS: Record<Direction, readonly Status[]> = {
  RECEIVED: ['ENDOSSE', 'RESTITUE', 'ANNULE'],
  ISSUED: ['ANNULE'],
};

const daysBetween = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);

/** How close the due date is, from the point of view of whoever takes cheques to the bank. */
function Delay({ due, today }: { due: string; today: string }) {
  const t = useT();
  const days = daysBetween(today, due);
  if (days === 0) return <Chip tone="warn">{t('check.today')}</Chip>;
  return days < 0 ? (
    <Chip tone="bad">{t('check.late', { count: -days })}</Chip>
  ) : (
    <Chip>{t('check.in', { count: days })}</Chip>
  );
}

/** Every cheque between the client's hand and the bank, sorted by what is due first. */
function Portfolio() {
  const t = useT();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const today = algiersDate(new Date());
  const [direction, setDirection] = useState<Direction>('RECEIVED');
  const [status, setStatus] = useState<Status>('RECU');
  const [chosen, setChosen] = useState<ReadonlyMap<string, Check>>(new Map());
  const summary = useApi(api.checks.summary, { query: { direction } }, { keepPrevious: true });
  const pages = useApiPages(api.checks.list, { query: { direction, status, limit: 100 } });
  const received = direction === 'RECEIVED';
  // A cheque that bounced may be presented a second time.
  const deposits =
    received && (status === 'RECU' || status === 'IMPAYE') && can(api.checks.deposit);
  const rows = pages.items ?? [];

  const show = (next: Status) => {
    setStatus(next);
    setChosen(new Map());
  };
  const lanes = LANES[direction].map((key): Lane<Status> => {
    const figures = summary.data?.items.find((item) => item.status === key);
    return {
      key,
      label: t(received ? `lane.${key as 'RECU'}` : `lane.issued.${key as 'RECU'}`),
      count: figures?.count ?? 0,
      amount: formatAmount(figures?.amount ?? '0'),
      ...(key === 'IMPAYE' && figures && figures.count > 0 ? { tone: 'bad' as const } : {}),
    };
  });
  const groups =
    status === 'RECU'
      ? [
          { key: 'late' as const, rows: rows.filter(({ dueDate }) => dueDate < today) },
          {
            key: 'week' as const,
            rows: rows.filter(
              ({ dueDate }) => dueDate >= today && daysBetween(today, dueDate) <= 7,
            ),
          },
          {
            key: 'later' as const,
            rows: rows.filter(({ dueDate }) => daysBetween(today, dueDate) > 7),
          },
        ].filter((group) => group.rows.length > 0)
      : [{ key: null, rows }];

  const toggle = (row: Check) => {
    const next = new Map(chosen);
    if (!next.delete(row.id)) next.set(row.id, row);
    setChosen(next);
  };
  const table = (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4 pb-3">
        <h1 className="text-title">{t('check.title')}</h1>
        <div className="flex flex-wrap items-center gap-3">
          <Segmented<Status | 'MAIN'>
            label={t('check.others')}
            value={OTHERS[direction].includes(status) ? status : 'MAIN'}
            options={[
              { value: 'MAIN', label: t('check.current') },
              ...OTHERS[direction].map((value) => ({
                value,
                label: t(`check.many.${value as 'ANNULE'}`),
              })),
            ]}
            onChange={(value) => {
              show(value === 'MAIN' ? 'RECU' : value);
            }}
          />
          <Segmented<Direction>
            label={t('check.direction')}
            value={direction}
            options={(['RECEIVED', 'ISSUED'] as const).map((value) => ({
              value,
              label: t(`check.${value}`),
            }))}
            onChange={(value) => {
              setDirection(value);
              show('RECU');
            }}
          />
        </div>
      </div>
      <Lanes label={t('check.title')} lanes={lanes} value={status} onChange={show} />
      {(pages.error ?? summary.error) && (
        <ErrorNotice
          error={pages.error ?? summary.error}
          onRetry={() => {
            void pages.refetch();
            void summary.refetch();
          }}
        />
      )}
      <LoadingLine active={pages.isFetching} />
      {pages.items?.length === 0 ? (
        <div className="px-5">
          <EmptyState title={t('check.none')}>{t('check.noneHint')}</EmptyState>
        </div>
      ) : (
        <CheckTable
          groups={groups}
          today={today}
          received={received}
          waiting={status === 'RECU' || status === 'REMIS_EN_BANQUE'}
          chosen={deposits ? chosen : null}
          onToggle={toggle}
        />
      )}
      {pages.hasNextPage && (
        <Button
          className="m-5 self-start"
          busy={pages.isFetchingNextPage}
          onClick={() => void pages.fetchNextPage()}
        >
          {t('action.loadMore')}
        </Button>
      )}
    </div>
  );
  useShortcuts([
    {
      combo: 'F3',
      label: t('payment.new'),
      run: () => {
        navigate(`${PAYMENTS}/new${received ? '' : '?supplier'}`);
      },
    },
  ]);
  return deposits ? (
    <Deposit
      checks={[...chosen.values()]}
      today={today}
      onDone={() => {
        setChosen(new Map());
      }}
    >
      {table}
    </Deposit>
  ) : (
    <Workspace>{table}</Workspace>
  );
}

/** The slip that goes to the bank with the cheques. */
function Deposit({
  checks,
  today,
  onDone,
  children,
}: {
  checks: readonly Check[];
  today: string;
  onDone: () => void;
  children: ReactNode;
}) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const { placesFor, ready } = usePlaces();
  const banks = placesFor('BANK_TRANSFER');
  const [bankId, setBankId] = useState('');
  const [date, setDate] = useState(today);
  const [slip, setSlip] = useState('');
  const [tried, setTried] = useState(false);
  const bank = banks.find(({ id }) => id === bankId) ?? banks[0];
  const deposit = useSureAction(api.checks.deposit, {
    refresh: MONEY,
    onDone: ({ count }) => {
      toast(t('deposit.done', { count }));
      setSlip('');
      setTried(false);
      onDone();
    },
  });
  const refused = useServerFieldErrors(deposit.error);
  const total = sum(checks.map(({ amount }) => amount));
  return (
    <>
      <Workspace
        wide
        aside={
          <>
            <Box title={t('deposit.title')}>
              <div className="grid gap-3">
                {deposit.error && <ErrorNotice error={deposit.error} />}
                {ready && !bank && <p className="text-stamp">{t('part.noPlace')}</p>}
                {bank && (
                  <SelectField
                    label={t('deposit.bank')}
                    value={bank.id}
                    options={banks.map((item) => ({
                      value: item.id,
                      label: name(item.name, item.nameAr),
                    }))}
                    onChange={setBankId}
                  />
                )}
                <DateField
                  label={t('deposit.date')}
                  value={date}
                  error={refused.date}
                  onChange={setDate}
                />
                <TextField
                  label={t('deposit.slip')}
                  code
                  maxLength={60}
                  autoComplete="off"
                  value={slip}
                  error={tried && slip.trim() === '' ? t('field.required') : refused.slipNo}
                  onChange={(event) => {
                    setSlip(event.target.value);
                  }}
                />
              </div>
              {checks.length > 0 && (
                <ul className="mt-4 border-t border-ink">
                  {checks.map((item) => (
                    <li
                      key={item.id}
                      className="flex items-baseline justify-between gap-3 border-b border-rule2 py-2 last:border-0"
                    >
                      <span className="min-w-0 truncate text-[13.5px]">
                        <bdi>{item.partner.name}</bdi>{' '}
                        <Figure className="text-ink2">{item.number}</Figure>
                      </span>
                      <Amount value={item.amount} />
                    </li>
                  ))}
                </ul>
              )}
            </Box>
            <Box title={t('deposit.after')}>
              <p className="text-ink2">{t('deposit.afterHint')}</p>
            </Box>
            <NetPanel
              label={t('deposit.count', { count: checks.length })}
              below={t('pay.currency')}
            >
              {formatAmount(total)}
            </NetPanel>
          </>
        }
      >
        {children}
      </Workspace>
      <PrimaryAction
        busy={deposit.isPending}
        onRun={() => {
          setTried(true);
          if (checks.length === 0) {
            toast(t('deposit.choose'), 'bad');
            return;
          }
          if (!bank || slip.trim() === '') return;
          deposit.mutate({
            body: {
              accountId: bank.id,
              date,
              slipNo: slip.trim(),
              checks: checks.map(({ id, version }) => ({ id, version })),
            },
          });
        }}
      >
        {t('deposit.run')}
      </PrimaryAction>
    </>
  );
}

const CELL = 'h-9 truncate border-b border-rule2 px-2';
const HEAD = 'h-[29px] truncate border-b border-ink px-2 text-label font-medium text-ink2';

/** Arrows move, the space bar chooses, Enter opens. */
function CheckTable({
  groups,
  today,
  received,
  waiting,
  chosen,
  onToggle,
}: {
  groups: readonly { key: 'late' | 'week' | 'later' | null; rows: readonly Check[] }[];
  today: string;
  received: boolean;
  waiting: boolean;
  chosen: ReadonlyMap<string, Check> | null;
  onToggle: (check: Check) => void;
}) {
  const t = useT();
  const [, navigate] = useLocation();
  const columns = chosen ? 8 : 7;
  return (
    <div className="relative overflow-x-auto" tabIndex={-1}>
      <table
        aria-label={t('check.title')}
        className="w-full min-w-[860px] table-fixed border-separate border-spacing-0"
        onKeyDown={(event) => {
          const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
          const handles = [
            ...event.currentTarget.querySelectorAll<HTMLElement>('[data-check-handle]'),
          ];
          const at = handles.findIndex((handle) => handle === document.activeElement);
          if (at < 0) return;
          if (step !== 0) {
            event.preventDefault();
            handles[at + step]?.focus();
          } else if (event.key === 'Enter' && handles[at] instanceof HTMLInputElement) {
            event.preventDefault();
            navigate(`${CHECKS}/${handles[at].value}`);
          }
        }}
      >
        <colgroup>
          {chosen && <col style={{ width: 44 }} />}
          {['11%', '23%', '13%', '10%', '14%', '16%', '13%'].map((width, index) => (
            <col key={index} style={{ width }} />
          ))}
        </colgroup>
        <thead>
          <tr>
            {chosen && (
              <th className={cx(HEAD, 'text-start')}>
                <span className="sr-only">{t('check.choose')}</span>
              </th>
            )}
            <th className={cx(HEAD, 'text-start', !chosen && 'ps-5')}>{t('check.due')}</th>
            <th className={cx(HEAD, 'text-start')}>
              {t(received ? 'party.client' : 'party.supplier')}
            </th>
            <th className={cx(HEAD, 'text-start')}>{t('part.bank')}</th>
            <th className={cx(HEAD, 'text-start')}>{t('check.number')}</th>
            <th className={cx(HEAD, 'text-start')}>{t('check.settles')}</th>
            <th className={cx(HEAD, 'text-start')}>
              {t(waiting ? 'check.delay' : 'payment.state')}
            </th>
            <th className={cx(HEAD, 'figure-cell pe-4')}>{t('column.amount')}</th>
          </tr>
        </thead>
        {groups.map((group) => (
          <tbody key={group.key ?? 'all'}>
            {group.key && (
              <tr className="bg-well">
                <th
                  colSpan={columns - 1}
                  className="h-[30px] border-b border-rule px-2 text-start text-[13px] font-semibold first:ps-4"
                >
                  {t(`group.${group.key}`, { count: group.rows.length })}
                </th>
                <td className="figure-cell border-b border-rule px-2 pe-4 font-semibold">
                  <Amount value={sum(group.rows.map(({ amount }) => amount))} />
                </td>
              </tr>
            )}
            {group.rows.map((row) => {
              const picked = chosen?.has(row.id) ?? false;
              const [first] = row.settles;
              return (
                <tr
                  key={row.id}
                  className={cx(
                    'has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-carbon',
                    picked ? 'bg-carbon-wash' : 'hover:bg-well',
                  )}
                >
                  {chosen && (
                    <td className={cx(CELL, 'ps-4')}>
                      <input
                        type="checkbox"
                        data-check-handle=""
                        value={row.id}
                        aria-label={t('check.chooseOne', { number: row.number })}
                        className="block size-[17px] accent-carbon outline-none"
                        checked={picked}
                        onChange={() => {
                          onToggle(row);
                        }}
                      />
                    </td>
                  )}
                  <td className={cx(CELL, !chosen && 'ps-5')}>
                    <DateText value={row.dueDate} />
                  </td>
                  <td className={CELL}>
                    <Link
                      href={`${CHECKS}/${row.id}`}
                      className="font-semibold hover:underline"
                      {...(chosen ? { tabIndex: -1 } : { 'data-check-handle': '' })}
                    >
                      <bdi>{row.partner.name}</bdi>
                    </Link>
                  </td>
                  <td className={CELL}>
                    <bdi>{row.bankName}</bdi>
                  </td>
                  <td className={CELL}>
                    <Figure>{row.number}</Figure>
                  </td>
                  <td className={cx(CELL, 'text-ink2')}>
                    {row.settles.length > 1
                      ? t('check.invoices', { count: row.settles.length })
                      : first
                        ? first.reference && <Figure>{first.reference}</Figure>
                        : t('check.advance')}
                  </td>
                  <td className={CELL}>
                    {waiting ? (
                      <Delay due={row.dueDate} today={today} />
                    ) : (
                      <Chip tone={TONES[row.status]}>{t(`check.${row.status}`)}</Chip>
                    )}
                  </td>
                  <td className={cx(CELL, 'figure-cell pe-4 text-figure')}>
                    <Amount value={row.amount} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>
    </div>
  );
}

type Step = 'clear' | 'bounce' | 'endorse' | 'giveBack' | 'cancel';
const STEP_OF: Partial<Record<Status, Step>> = {
  ENCAISSE: 'clear',
  IMPAYE: 'bounce',
  ENDOSSE: 'endorse',
  RESTITUE: 'giveBack',
  ANNULE: 'cancel',
};

/** One cheque: where it is, how it got there, and what can happen to it next. */
function CheckPage({ id }: { id: string }) {
  const t = useT();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [open, setOpen] = useState<Step | 'deposit' | null>(null);
  const today = algiersDate(new Date());
  const check = useApi(api.checks.get, { params: { id } });
  useShortcuts([
    {
      combo: 'Escape',
      label: t('action.close'),
      run: () => {
        navigate(CHECKS);
      },
    },
  ]);
  if (check.error) return <ErrorNotice error={check.error} onRetry={() => void check.refetch()} />;
  const it = check.data;
  if (!it) return <LoadingLine active />;
  const received = it.direction === 'RECEIVED';
  const steps = can(api.checks.clear)
    ? it.nextStatuses.flatMap((status): (Step | 'deposit')[] =>
        status === 'REMIS_EN_BANQUE' ? ['deposit'] : STEP_OF[status] ? [STEP_OF[status]] : [],
      )
    : [];
  const [usual, ...others] = steps;
  const label = (step: Step | 'deposit') => t(received ? `step.${step}` : `step.issued.${step}`);
  const close = () => {
    setOpen(null);
  };
  return (
    <>
      <Workspace
        aside={
          <>
            {others.length > 0 && (
              <Box title={t('payment.next')}>
                <div className="grid justify-items-start gap-1">
                  {others.map((step) => (
                    <Button
                      key={step}
                      variant="quiet"
                      onClick={() => {
                        setOpen(step);
                      }}
                    >
                      {label(step)}
                    </Button>
                  ))}
                </div>
              </Box>
            )}
            <Box title={t('check.settles')}>
              {it.settles.length === 0 ? (
                <p className="text-ink2">{t('check.advanceHint')}</p>
              ) : (
                <ul>
                  {it.settles.map((item, index) => (
                    <li key={item.documentId ?? index} className="py-1">
                      <Figure>{item.reference ?? '–'}</Figure>
                    </li>
                  ))}
                </ul>
              )}
              {it.paymentId && (
                <p className="mt-1">
                  <GoLink href={`${PAYMENTS}/${it.paymentId}`}>{t('check.payment')}</GoLink>
                </p>
              )}
            </Box>
            <NetPanel
              label={t(it.kind === 'EFFET' ? 'method.DRAFT' : 'method.CHECK')}
              below={t('pay.currency')}
            >
              {formatAmount(it.amount)}
            </NetPanel>
          </>
        }
      >
        <SheetHead
          title={t(it.kind === 'EFFET' ? 'method.DRAFT' : 'method.CHECK')}
          state={
            <>
              <Figure className="text-[17px] font-semibold text-ink">{it.number}</Figure>
              <p className="mt-1.5 flex flex-wrap gap-1.5">
                <Chip tone={TONES[it.status]}>
                  {t(received ? `check.${it.status}` : `check.issued.${it.status}`)}
                </Chip>
                {(it.status === 'RECU' || it.status === 'REMIS_EN_BANQUE') && (
                  <Delay due={it.dueDate} today={today} />
                )}
              </p>
            </>
          }
          party={
            <div className="min-w-0">
              <p className="text-[13px] text-ink2">
                {t(received ? 'party.client' : 'party.supplier')}
              </p>
              <p className="mt-0.5 truncate text-name font-semibold">
                <bdi>{it.partner.name}</bdi>
              </p>
              {it.drawerName && it.drawerName !== it.partner.name && (
                <p className="text-ink2">
                  {t('check.drawer')} <bdi>{it.drawerName}</bdi>
                </p>
              )}
              {it.endorsedTo && (
                <p className="text-ink2">
                  {t('check.endorsedTo')} <bdi>{it.endorsedTo.name}</bdi>
                </p>
              )}
              <p className="mt-1">
                <GoLink
                  href={
                    received
                      ? `/clients/statements/${it.partner.id}`
                      : `/purchases/suppliers/${it.partner.id}`
                  }
                >
                  {t('payment.statement')}
                </GoLink>
              </p>
            </div>
          }
          facts={
            <div className="grid w-full max-w-[330px] content-start">
              <Fact label={t('part.bank')}>
                <bdi>{it.bankName}</bdi>
              </Fact>
              <Fact label={t('check.issued')}>
                <DateText value={it.issuedOn} />
              </Fact>
              <Fact label={t('check.due')}>
                <DateText value={it.dueDate} />
              </Fact>
              {it.depositSlipNo && (
                <Fact label={t('check.slip')}>
                  <Figure>{it.depositSlipNo}</Figure>
                </Fact>
              )}
            </div>
          }
        />
        <div className="px-5">
          <h2 className="border-b border-ink pb-1.5 text-[15px]">{t('check.history')}</h2>
          <ol>
            {it.events.map((event) => (
              <li
                key={event.id}
                className="grid grid-cols-[100px_minmax(0,1fr)_auto] items-baseline gap-4 border-b border-rule2 py-2.5"
              >
                <DateText value={event.date} />
                <span className="min-w-0">
                  <b className="font-semibold">
                    {t(received ? `check.${event.to}` : `check.issued.${event.to}`)}
                  </b>
                  {event.reason && (
                    <span className="block text-ink2">
                      <bdi>{event.reason}</bdi>
                    </span>
                  )}
                  {event.bankFee && (
                    <span className="block text-ink2">
                      {t('check.fee')} <Amount value={event.bankFee} unit />
                    </span>
                  )}
                </span>
                <span className="text-end text-[13px] text-ink2">
                  <bdi>{event.by}</bdi>
                  <br />
                  <InstantText value={event.at} />
                </span>
              </li>
            ))}
          </ol>
          {it.bouncedCount > 1 && (
            <p className="py-3 text-stamp">{t('check.bouncedTimes', { count: it.bouncedCount })}</p>
          )}
        </div>
      </Workspace>
      {usual && (
        <PrimaryAction
          onRun={() => {
            setOpen(usual);
          }}
        >
          {label(usual)}
        </PrimaryAction>
      )}
      {open === 'deposit' && <DepositOne check={it} onClose={close} />}
      {open === 'clear' && <ClearDialog check={it} title={label('clear')} onClose={close} />}
      {open === 'bounce' && <BounceDialog check={it} title={label('bounce')} onClose={close} />}
      {open === 'endorse' && <EndorseDialog check={it} onClose={close} />}
      {(open === 'giveBack' || open === 'cancel') && (
        <UndoDialog check={it} step={open} title={label(open)} onClose={close} />
      )}
    </>
  );
}

interface StepProps {
  check: Detail;
  onClose: () => void;
}

/** The common part of each step: a date, and what it does to the client's account. */
function StepDialog({
  title,
  error,
  busy,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  error: Error | null;
  busy: boolean;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <Dialog
      title={title}
      onClose={onClose}
      onSubmit={onSubmit}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={busy}>
            {title}
          </Button>
        </>
      }
    >
      {error && <ErrorNotice error={error} />}
      {children}
    </Dialog>
  );
}
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value);

function DepositOne({ check, onClose }: StepProps) {
  const t = useT();
  const name = useNames();
  const { placesFor } = usePlaces();
  const banks = placesFor('BANK_TRANSFER');
  const [bankId, setBankId] = useState('');
  const [date, setDate] = useState(algiersDate(new Date()));
  const [slip, setSlip] = useState('');
  const [tried, setTried] = useState(false);
  const bank = banks.find(({ id }) => id === bankId) ?? banks[0];
  const deposit = useSureAction(api.checks.deposit, { refresh: MONEY, onDone: onClose });
  const refused = useServerFieldErrors(deposit.error);
  return (
    <StepDialog
      title={t('step.deposit')}
      error={deposit.error}
      busy={deposit.isPending}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!bank || slip.trim() === '' || !isDate(date)) return;
        deposit.mutate({
          body: {
            accountId: bank.id,
            date,
            slipNo: slip.trim(),
            checks: [{ id: check.id, version: check.version }],
          },
        });
      }}
    >
      {bank ? (
        <SelectField
          label={t('deposit.bank')}
          value={bank.id}
          options={banks.map((item) => ({ value: item.id, label: name(item.name, item.nameAr) }))}
          onChange={setBankId}
        />
      ) : (
        <p className="text-stamp">{t('part.noPlace')}</p>
      )}
      <div className="grid grid-cols-2 gap-4">
        <TextField
          label={t('deposit.slip')}
          code
          autoFocus
          maxLength={60}
          value={slip}
          error={tried && slip.trim() === '' ? t('field.required') : undefined}
          onChange={(event) => {
            setSlip(event.target.value);
          }}
        />
        <DateField
          label={t('deposit.date')}
          value={date}
          error={refused.date ?? (tried && !isDate(date) ? t('field.invalid') : undefined)}
          onChange={setDate}
        />
      </div>
    </StepDialog>
  );
}

function ClearDialog({ check, title, onClose }: StepProps & { title: string }) {
  const t = useT();
  const [date, setDate] = useState(algiersDate(new Date()));
  const clear = useSureAction(api.checks.clear, { refresh: MONEY, onDone: onClose });
  const refused = useServerFieldErrors(clear.error);
  return (
    <StepDialog
      title={title}
      error={clear.error}
      busy={clear.isPending}
      onClose={onClose}
      onSubmit={() => {
        if (isDate(date))
          clear.mutate({ params: { id: check.id }, body: { version: check.version, date } });
      }}
    >
      <p>{t(check.direction === 'RECEIVED' ? 'clear.text' : 'clear.issuedText')}</p>
      <DateField
        label={t('clear.date')}
        autoFocus
        value={date}
        error={refused.date ?? (isDate(date) ? undefined : t('field.invalid'))}
        onChange={setDate}
      />
    </StepDialog>
  );
}

function BounceDialog({ check, title, onClose }: StepProps & { title: string }) {
  const t = useT();
  const [date, setDate] = useState(algiersDate(new Date()));
  const [reason, setReason] = useState('');
  const [fee, setFee] = useState('');
  const [tried, setTried] = useState(false);
  const bounce = useSureAction(api.checks.bounce, { refresh: MONEY, onDone: onClose });
  const refused = useServerFieldErrors(bounce.error);
  const bankFee = fee.trim() === '' ? null : parseDecimalInput(fee);
  const feeWrong = fee.trim() !== '' && (bankFee === null || !isPositive(bankFee));
  const short = reason.trim().length < 5;
  return (
    <StepDialog
      title={title}
      error={bounce.error}
      busy={bounce.isPending}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (short || feeWrong || !isDate(date)) return;
        bounce.mutate({
          params: { id: check.id },
          body: {
            version: check.version,
            date,
            reason: reason.trim(),
            ...(bankFee ? { bankFee } : {}),
          },
        });
      }}
    >
      <p>{t(check.direction === 'RECEIVED' ? 'bounce.text' : 'bounce.issuedText')}</p>
      <TextAreaField
        label={t('bounce.reason')}
        autoFocus
        rows={2}
        maxLength={500}
        value={reason}
        error={tried && short ? t('field.tooShort', { min: 5 }) : undefined}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
      <div className="grid grid-cols-2 gap-4">
        <DateField label={t('bounce.date')} value={date} error={refused.date} onChange={setDate} />
        <AmountField
          label={t('bounce.fee')}
          optional
          value={fee}
          error={refused.bankFee ?? (tried && feeWrong ? t('field.invalid') : undefined)}
          onChange={setFee}
        />
      </div>
    </StepDialog>
  );
}

function EndorseDialog({ check, onClose }: StepProps) {
  const t = useT();
  const [supplier, setSupplier] = useState<Api.Supplier | null>(null);
  const [tried, setTried] = useState(false);
  const endorse = useSureAction(api.checks.endorse, { refresh: MONEY, onDone: onClose });
  return (
    <StepDialog
      title={t('step.endorse')}
      error={endorse.error}
      busy={endorse.isPending}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (supplier)
          endorse.mutate({
            params: { id: check.id },
            body: { version: check.version, supplierId: supplier.id, allocate: 'OLDEST_FIRST' },
          });
      }}
    >
      <p>{t('endorse.text')}</p>
      {supplier ? (
        <div className="flex items-baseline justify-between gap-4 border-y border-rule py-2">
          <bdi className="font-semibold">{supplier.legalName}</bdi>
          <Button
            variant="quiet"
            onClick={() => {
              setSupplier(null);
            }}
          >
            {t('schedule.otherSupplier')}
          </Button>
        </div>
      ) : (
        <div className="min-h-[280px]">
          <SupplierPicker onChoose={setSupplier} />
          {tried && (
            <p role="alert" className="mt-1 text-label text-stamp">
              {t('field.required')}
            </p>
          )}
        </div>
      )}
      {supplier && (
        <Line label={t('party.balance')}>
          <Amount value={supplier.balance} />
        </Line>
      )}
    </StepDialog>
  );
}

function UndoDialog({
  check,
  step,
  title,
  onClose,
}: StepProps & { step: 'giveBack' | 'cancel'; title: string }) {
  const t = useT();
  const done = { refresh: MONEY, onDone: onClose };
  const giveBack = useSureAction(api.checks.giveBack, done);
  const cancel = useSureAction(api.checks.cancel, done);
  const action = step === 'cancel' ? cancel : giveBack;
  return (
    <ReasonDialog
      title={title}
      confirm={title}
      danger={step === 'cancel'}
      error={action.error}
      busy={action.isPending}
      onConfirm={(reason) => {
        action.mutate({
          params: { id: check.id },
          body: { version: check.version, reason },
        });
      }}
      onClose={onClose}
    >
      <p>{t(`${step}.text`)}</p>
    </ReasonDialog>
  );
}
