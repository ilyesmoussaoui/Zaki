import { Button, DateField, ErrorNotice, LoadingLine, useLocale } from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { algiersDate } from '@zaki/i18n';
import { useCallback, useMemo, useState, type ReactNode } from 'react';
import { useAction, useApi } from '../api.js';
import { useSession } from '../session.js';
import { FilterSelect } from '../shared/ledger.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';

export interface Range {
  readonly from: string;
  readonly to: string;
}
export interface Books {
  readonly years: readonly Api.AccountingYear[];
  readonly journals: readonly Api.Journal[];
  readonly autoPosting: boolean;
}

/** Every accounting screen needs an open year. Until there is one, it offers to open it. */
export function WithBooks({ children }: { children: (books: Books) => ReactNode }) {
  const setup = useApi(api.accountingSetup.get, {});
  const years = useApi(
    api.accountingPeriods.years,
    {},
    { enabled: setup.data?.ready === true, keepPrevious: true },
  );
  const error = setup.error ?? years.error;
  if (error) {
    return (
      <div className="flex-1 bg-sheet p-6">
        <ErrorNotice
          error={error}
          onRetry={() => {
            void setup.refetch();
            void years.refetch();
          }}
        />
      </div>
    );
  }
  if (setup.data && !setup.data.ready)
    return <OpenBooks suggested={setup.data.suggestedYearStart} />;
  if (!setup.data || !years.data?.items.length) {
    return (
      <div className="flex-1 bg-sheet">
        <LoadingLine active />
      </div>
    );
  }
  const { journals, autoPosting } = setup.data;
  return children({ years: years.data.items, journals, autoPosting });
}

const ALL_ACCOUNTING = [
  api.accountingSetup.get,
  api.accountingPeriods.years,
  api.glAccounts.list,
  api.postingRules.list,
  api.accountingFacts.list,
  api.accountantPortal.get,
];

function OpenBooks({ suggested }: { suggested: string }) {
  const t = useT();
  const { can } = useSession();
  const [start, setStart] = useState(suggested);
  const open = useAction(api.accountingSetup.open, { refresh: ALL_ACCOUNTING });
  const run = () => {
    if (/^\d{4}-\d{2}-01$/.test(start)) open.mutate({ body: { yearStartsOn: start } });
  };
  return (
    <div className="flex-1 bg-sheet px-6 pt-5 pb-8">
      <h1 className="text-title">{t('open.title')}</h1>
      {can(api.accountingSetup.open) ? (
        <form
          className="mt-4 grid max-w-[62ch] gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            run();
          }}
        >
          <p>{t('open.text')}</p>
          <p className="text-ink2">{t('open.later')}</p>
          {open.error && <ErrorNotice error={open.error} />}
          <DateField
            className="max-w-[260px]"
            label={t('open.year')}
            hint={t('open.yearHint')}
            autoFocus
            value={start}
            error={/^\d{4}-\d{2}-(?!01)\d{2}$/.test(start) ? t('open.yearHint') : undefined}
            onChange={setStart}
          />
          <PrimaryAction busy={open.isPending} onRun={run}>
            {t('open.start')}
          </PrimaryAction>
        </form>
      ) : (
        <p className="mt-3 max-w-[62ch]">{t('open.notYours')}</p>
      )}
    </div>
  );
}

/** The year of today, or the last one that was opened. */
export function currentYear(years: readonly Api.AccountingYear[]): Api.AccountingYear | undefined {
  const today = algiersDate(new Date());
  return years.find(({ startsOn, endsOn }) => startsOn <= today && today <= endsOn) ?? years.at(-1);
}

export function useMonthNames(style: 'long' | 'short' = 'long') {
  const { locale } = useLocale();
  return useMemo(() => {
    const format = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-DZ-u-nu-latn' : 'fr-FR', {
      month: style,
      timeZone: 'UTC',
    });
    return (date: string) => format.format(new Date(`${date}T00:00:00Z`));
  }, [locale, style]);
}

/**
 * The months an accountant is working on. They follow from one accounting page to the next, so
 * a figure of the balance opens the same months of the ledger.
 */
export function useRange(books: Books): readonly [Range, (range: Range) => void] {
  const { dossier } = useSession();
  const key = `zaki.accounting.range.${dossier?.id ?? ''}`;
  const [range, setRange] = useState<Range>(() => {
    const [from = '', to = ''] = (sessionStorage.getItem(key) ?? '').split('/');
    const known = books.years.some(({ startsOn, endsOn }) => startsOn <= from && to <= endsOn);
    if (known && from !== '' && from <= to) return { from, to };
    const year = currentYear(books.years);
    return { from: year?.startsOn ?? '', to: year?.endsOn ?? '' };
  });
  const change = useCallback(
    (next: Range) => {
      sessionStorage.setItem(key, `${next.from}/${next.to}`);
      setRange(next);
    },
    [key],
  );
  return [range, change];
}

/** Whole months of one year: the only slices that a closed period can vouch for. */
export function RangePicker({
  books,
  range,
  onChange,
}: {
  books: Books;
  range: Range;
  onChange: (range: Range) => void;
}) {
  const t = useT();
  const month = useMonthNames();
  const year =
    books.years.find(({ startsOn, endsOn }) => startsOn <= range.from && range.from <= endsOn) ??
    books.years[0];
  if (!year) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <YearSelect
        years={books.years}
        value={year}
        onChange={({ startsOn, endsOn }) => {
          onChange({ from: startsOn, to: endsOn });
        }}
      />
      <span className="text-ink2">{t('range.from')}</span>
      <FilterSelect
        label={t('range.from')}
        value={range.from}
        options={year.periods.map(({ startsOn }) => ({ value: startsOn, label: month(startsOn) }))}
        onChange={(from) => {
          const own = year.periods.find(({ startsOn }) => startsOn === from);
          onChange({ from, to: range.to < from ? (own?.endsOn ?? range.to) : range.to });
        }}
      />
      <span className="text-ink2">{t('range.to')}</span>
      <FilterSelect
        label={t('range.to')}
        value={range.to}
        options={year.periods
          .filter(({ endsOn }) => endsOn >= range.from)
          .map(({ endsOn }) => ({ value: endsOn, label: month(endsOn) }))}
        onChange={(to) => {
          onChange({ from: range.from, to });
        }}
      />
    </div>
  );
}

export function YearSelect({
  years,
  value,
  onChange,
}: {
  years: readonly Api.AccountingYear[];
  value: Api.AccountingYear;
  onChange: (year: Api.AccountingYear) => void;
}) {
  const t = useT();
  if (years.length === 1) {
    return (
      <span className="font-semibold">
        {t('range.year')} <bdi className="figure">{value.label}</bdi>
      </span>
    );
  }
  return (
    <FilterSelect
      label={t('range.year')}
      value={value.id}
      options={years.map(({ id, label }) => ({ value: id, label: `${t('range.year')} ${label}` }))}
      onChange={(id) => {
        const chosen = years.find((year) => year.id === id);
        if (chosen) onChange(chosen);
      }}
    />
  );
}

/** Retries nothing by itself: the person asked for the file and sees why it did not come. */
export function PrintButton() {
  const t = useT();
  return (
    <Button
      onClick={() => {
        window.print();
      }}
    >
      {t('action.print')}
    </Button>
  );
}
