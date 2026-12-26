import {
  Box,
  Button,
  CheckList,
  cx,
  Figure,
  GoLink,
  InstantText,
  LoadingLine,
  Notice,
  ErrorNotice,
  Section,
  useToast,
  Workspace,
  type CheckTone,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { algiersDate, formatAmount } from '@zaki/i18n';
import { useState } from 'react';
import { useAction, useApi } from '../api.js';
import { isZero } from '../decimal.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { AFTER_ENTRY } from './after-entry.js';
import { useT } from './messages.js';
import { Money, PeriodChip, useExport } from './parts.js';
import { entryHref, JOURNALS, ledgerHref } from './paths.js';
import { isToAccept, UninvoicedBox, useUninvoiced } from './uninvoiced.js';
import { currentYear, useMonthNames, WithBooks, YearSelect, type Books } from './range.js';

export function Periods() {
  return <WithBooks>{(books) => <PeriodsPage books={books} />}</WithBooks>;
}

const REFRESH = [
  ...AFTER_ENTRY,
  api.accountantPortal.get,
  api.accountingFacts.list,
  api.uninvoicedSales.get,
];

function PeriodsPage({ books }: { books: Books }) {
  const t = useT();
  const toast = useToast();
  const month = useMonthNames();
  const { can } = useSession();
  const [yearId, setYearId] = useState(() => currentYear(books.years)?.id);
  const [ask, setAsk] = useState<Api.AccountingPeriod | 'year' | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const today = algiersDate(new Date());
  const year = books.years.find(({ id }) => id === yearId) ?? books.years[0];
  const periods = year?.periods ?? [];
  // The month of today, or the end of a year that is over.
  const started = periods.findLast(({ startsOn }) => startsOn <= today) ?? periods[0];
  const [seen, setSeen] = useState<string | null>(null);
  const shown = periods.find(({ id }) => id === seen) ?? started;

  const done = (message: 'periods.closed' | 'periods.reopened' | 'periods.locked') => ({
    refresh: REFRESH,
    onDone: (period: Api.AccountingPeriod) => {
      setAsk(null);
      toast(t(message, { month: month(period.startsOn) }));
    },
  });
  const close = useAction(api.accountingPeriods.close, done('periods.closed'));
  const reopen = useAction(api.accountingPeriods.reopen, done('periods.reopened'));
  const lock = useAction(api.accountingPeriods.lock, done('periods.locked'));
  const closeYear = useAction(api.accountingPeriods.closeYear, {
    refresh: REFRESH,
    onDone: ({ openingEntryId, result }) => {
      setAsk(null);
      setOpening(openingEntryId);
      toast(t('periods.yearClosed', { result: formatAmount(result) }));
    },
  });
  const next = periods.find(({ status }) => status !== 'LOCKED');
  // Months are closed in order, so the first open one is where this entry is still missing.
  const open = periods.find(({ status }) => status === 'OPEN');
  const toInvoice = isToAccept(useUninvoiced(open?.id).data);
  if (!year || !shown) return null;
  const may = can(api.accountingPeriods.close) && year.status === 'OPEN';
  const left = periods.filter(({ status }) => status !== 'LOCKED').length;
  const act = (period: Api.AccountingPeriod, action: typeof close) => {
    action.mutate({ params: { id: period.id }, body: { version: period.version } });
  };
  const failure = close.error ?? reopen.error;
  return (
    <Workspace wide aside={<PeriodAside period={shown} year={year} />}>
      <div className="flex flex-wrap items-end justify-between gap-4 px-6 pt-5 pb-4">
        <h1 className="text-title">{t('periods.title')}</h1>
        <YearSelect
          years={books.years}
          value={year}
          onChange={({ id }) => {
            setYearId(id);
            setSeen(null);
          }}
        />
      </div>
      <div className="px-6 pb-8">
        {failure && <ErrorNotice className="mb-4" error={failure} />}
        <div className="relative overflow-x-auto">
          <table
            aria-label={t('periods.title')}
            className="mb-8 w-full min-w-[700px] table-fixed border-separate border-spacing-0"
          >
            <colgroup>
              <col className="w-[15%]" />
              <col className="w-[10%]" />
              <col className="w-[19%]" />
              <col />
              <col className="w-[112px]" />
              <col className="w-[184px]" />
            </colgroup>
            <thead>
              <tr className="text-label text-ink2 *:h-[30px] *:border-y *:border-ink *:px-2 *:font-medium">
                <th scope="col" className="text-start">
                  {t('periods.month')}
                </th>
                <th scope="col" className="figure-cell">
                  {t('periods.entries')}
                </th>
                <th scope="col" className="figure-cell">
                  {t('periods.movement')}
                </th>
                <th scope="col" className="text-start">
                  {t('periods.todo')}
                </th>
                <th scope="col" className="text-start">
                  {t('periods.status')}
                </th>
                <th scope="col">
                  <span className="sr-only">{t('periods.close')}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {periods.map((period) => {
                const future = period.startsOn > today;
                const todo = [
                  period.waiting > 0 && t('periods.waiting', { count: period.waiting }),
                  period.drafts > 0 && t('periods.drafts', { count: period.drafts }),
                  period.id === open?.id && toInvoice && t('uninvoiced.title'),
                ].filter(Boolean);
                return (
                  <tr
                    key={period.id}
                    className={cx(
                      '*:h-11 *:border-b *:border-rule2 *:px-2',
                      period.id === shown.id && 'bg-carbon-wash',
                      future && 'text-ink2',
                    )}
                  >
                    <th scope="row" className="text-start">
                      <button
                        type="button"
                        aria-pressed={period.id === shown.id}
                        className="font-semibold first-letter:uppercase hover:underline"
                        onClick={() => {
                          setSeen(period.id);
                        }}
                      >
                        {month(period.startsOn)}
                      </button>
                    </th>
                    <td className="figure-cell text-figure">
                      {period.entries > 0 && <Figure>{period.entries}</Figure>}
                    </td>
                    <td className="figure-cell text-figure">
                      <Money value={period.debit} />
                    </td>
                    <td className="leading-tight text-warn">{todo.join(' · ')}</td>
                    <td>
                      {(!future || period.status !== 'OPEN') && (
                        <PeriodChip status={period.status} />
                      )}
                    </td>
                    <td>
                      {may && !future && (
                        <span className="flex justify-end gap-3">
                          {period.status === 'OPEN' && (
                            <Button
                              variant="quiet"
                              className="text-body"
                              onClick={() => {
                                act(period, close);
                              }}
                            >
                              {t('periods.close')}
                            </Button>
                          )}
                          {period.status === 'CLOSED' && (
                            <>
                              <Button
                                variant="quiet"
                                className="text-body"
                                onClick={() => {
                                  act(period, reopen);
                                }}
                              >
                                {t('periods.reopen')}
                              </Button>
                              {period.id === next?.id && (
                                <Button
                                  variant="quiet"
                                  className="text-body"
                                  onClick={() => {
                                    setAsk(period);
                                  }}
                                >
                                  {t('periods.lock')}
                                </Button>
                              )}
                            </>
                          )}
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <Section title={t('periods.year')} hint={t('periods.yearHint')}>
          {year.status !== 'OPEN' ? (
            <Notice
              tone="ok"
              className="mt-3"
              title={t('periods.yearIsClosed', { year: year.label })}
              action={
                opening && <GoLink href={entryHref(opening)}>{t('periods.openingEntry')}</GoLink>
              }
            />
          ) : (
            <div className="flex flex-wrap items-center gap-4 pt-3">
              <Button
                variant="danger"
                disabled={left > 0 || !can(api.accountingPeriods.closeYear)}
                onClick={() => {
                  setAsk('year');
                }}
              >
                {t('periods.closeYear', { year: year.label })}
              </Button>
              {left > 0 && (
                <span className="text-ink2">{t('periods.yearLeft', { count: left })}</span>
              )}
            </div>
          )}
        </Section>
      </div>
      {may && next && next.endsOn < today && (
        <PrimaryAction
          busy={close.isPending || lock.isPending}
          onRun={() => {
            if (next.status === 'OPEN') act(next, close);
            else setAsk(next);
          }}
        >
          {t(next.status === 'OPEN' ? 'periods.closeMonth' : 'periods.lockMonth', {
            month: month(next.startsOn),
          })}
        </PrimaryAction>
      )}
      {ask !== null && ask !== 'year' && (
        <ConfirmDialog
          title={t('periods.lockMonth', { month: month(ask.startsOn) })}
          confirm={t('periods.lock')}
          danger
          busy={lock.isPending}
          error={lock.error}
          onConfirm={() => {
            act(ask, lock);
          }}
          onClose={() => {
            lock.reset();
            setAsk(null);
          }}
        >
          <p>{t('periods.lockText')}</p>
        </ConfirmDialog>
      )}
      {ask === 'year' && (
        <ConfirmDialog
          title={t('periods.closeYear', { year: year.label })}
          confirm={t('periods.closeYear', { year: year.label })}
          danger
          busy={closeYear.isPending}
          error={closeYear.error}
          onConfirm={() => {
            closeYear.mutate({ params: { id: year.id }, body: { version: year.version } });
          }}
          onClose={() => {
            closeYear.reset();
            setAsk(null);
          }}
        >
          <p>{t('periods.closeYearText', { year: year.label })}</p>
        </ConfirmDialog>
      )}
    </Workspace>
  );
}

const TONES: Partial<Record<Api.AccountingControl['status'], CheckTone>> = {
  OK: 'ok',
  WARNING: 'warn',
  ERROR: 'bad',
};
const ORDER = ['ERROR', 'WARNING', 'OK', 'UNAVAILABLE'];
const COUNTS = ['WAITING_FACTS', 'DRAFTS'];
/** These name what is left on an account that should end at zero. */
const LEFT = ['GOODS_IN_TRANSIT', 'SUSPENSE', 'TRANSFERS'];

function PeriodAside({ period, year }: { period: Api.AccountingPeriod; year: Api.AccountingYear }) {
  const t = useT();
  const month = useMonthNames();
  const { save, busy } = useExport();
  const controls = useApi(
    api.accountingControls.get,
    { query: { asOf: period.endsOn } },
    { keepPrevious: true },
  );
  const items = [...(controls.data?.items ?? [])]
    .filter(({ status }) => status !== 'UNAVAILABLE')
    .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status));
  const hint = (control: Api.AccountingControl) => {
    if (control.status === 'OK') {
      const cents = control.difference && !isZero(control.difference) ? control.difference : null;
      return cents
        ? t('control.rounding', { amount: formatAmount(cents.replace(/^-/, '')) })
        : control.detail;
    }
    if (COUNTS.includes(control.key))
      return t('control.count', { count: Number(control.accounting) });
    const left = LEFT.includes(control.key);
    const amount = left ? control.accounting : control.difference;
    const text =
      amount &&
      t(
        control.key === 'WAGES_AS_EXPENSE'
          ? 'control.wages'
          : left
            ? 'control.left'
            : 'control.gap',
        {
          amount: formatAmount(amount.replace(/^-/, '')),
        },
      );
    return [control.detail, text].filter(Boolean).join(' · ');
  };
  return (
    <>
      <UninvoicedBox key={period.id} period={period} />
      <Box title={t('controls.title', { month: month(period.startsOn) })}>
        <LoadingLine active={controls.isFetching} />
        {controls.error ? (
          <ErrorNotice error={controls.error} onRetry={() => void controls.refetch()} />
        ) : (
          <CheckList
            checks={items.map((control) => ({
              key: `${control.key} ${control.accountCode ?? ''}`,
              tone: TONES[control.status] ?? 'warn',
              toneLabel: t(`controls.${control.status}`),
              text: t(`control.${control.key}`),
              hint: hint(control),
              action:
                control.status === 'OK' ? null : COUNTS.includes(control.key) ? (
                  <GoLink href={control.key === 'DRAFTS' ? JOURNALS : `${JOURNALS}?view=waiting`}>
                    {t('control.open')}
                  </GoLink>
                ) : (
                  control.accountCode && (
                    <GoLink href={ledgerHref(control.accountCode)}>
                      <Figure>{control.accountCode}</Figure>
                    </GoLink>
                  )
                ),
            }))}
          />
        )}
      </Box>
      {period.lockedAt && (
        <Box title={t('periods.LOCKED')}>
          <p>
            <InstantText value={period.lockedAt} />{' '}
            {period.lockedBy && t('periods.lockedBy', { name: period.lockedBy })}
          </p>
          {period.recordHash && (
            <p className="mt-2 text-label text-ink2">
              {t('periods.hash')}
              <bdi className="figure block whitespace-normal! break-all">{period.recordHash}</bdi>
            </p>
          )}
        </Box>
      )}
      <Box title={t('periods.exports')}>
        <p className="mb-2 text-label text-ink2">{t('periods.exportsHint')}</p>
        <ul>
          {(['entries', 'journal-totals', 'ledger', 'trial-balance'] as const).map((kind) => (
            <li key={kind} className="border-b border-rule2 last:border-0">
              <button
                type="button"
                disabled={busy !== null}
                className="flex min-h-9 w-full items-center justify-between gap-3 text-start hover:text-carbon"
                onClick={() => void save(kind, { from: year.startsOn, to: period.endsOn })}
              >
                {t(`export.${kind}`)}
                <span className="font-medium text-carbon underline underline-offset-3">
                  {t('action.export')}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Box>
    </>
  );
}
