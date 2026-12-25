import type { api, Endpoint } from '@zaki/contracts';
import {
  allows,
  CLIENT_SECTIONS,
  cx,
  LinkTabs,
  useLocale,
  useProblemText,
  useToast,
  type Check,
} from '@zaki/ui';
import { formatAmount, formatDate } from '@zaki/i18n';
import { useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { call } from '../api.js';
import { useSession } from '../session.js';
import { useT } from './messages.js';
import { FIRST_YEAR, monthsOf, thisMonth, useCalendar, yearOf } from './period.js';

/** The pages of payroll follow each other every month, so they stay one click apart. */
export function PayrollDesk({ children }: { children: ReactNode }) {
  const t = useT();
  const { access } = useSession();
  const [location] = useLocation();
  const pages = (CLIENT_SECTIONS.find((section) => section.key === 'payroll')?.pages ?? []).filter(
    (page) => allows(page, access),
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="-mt-3 mb-1 px-1">
        <LinkTabs
          label={t('nav.payroll')}
          current={pages.find((page) => location.startsWith(page.path))?.path ?? ''}
          items={pages.map((page) => ({ href: page.path, label: t(page.label) }))}
        />
      </div>
      {children}
    </div>
  );
}

const ARROW =
  'grid size-8 place-items-center text-[19px] leading-none hover:bg-well disabled:text-rule rtl:-scale-x-100';

/** Something with a before and an after: a month, a year. */
export function Stepper({
  label,
  onStep,
  canGoBack = true,
  canGoOn = true,
  before,
  after,
}: {
  label: ReactNode;
  onStep: (step: 1 | -1) => void;
  canGoBack?: boolean;
  canGoOn?: boolean;
  before: string;
  after: string;
}) {
  return (
    <div className="flex items-center gap-1 text-[16px] font-semibold">
      <button
        type="button"
        aria-label={before}
        disabled={!canGoBack}
        className={ARROW}
        onClick={() => {
          onStep(-1);
        }}
      >
        <span aria-hidden>‹</span>
      </button>
      <span className="min-w-12 text-center" aria-live="polite">
        {label}
      </span>
      <button
        type="button"
        aria-label={after}
        disabled={!canGoOn}
        className={ARROW}
        onClick={() => {
          onStep(1);
        }}
      >
        <span aria-hidden>›</span>
      </button>
    </div>
  );
}

export function YearStepper({
  year,
  onChange,
}: {
  year: number;
  onChange: (year: number) => void;
}) {
  const t = useT();
  return (
    <Stepper
      label={<span className="figure">{year}</span>}
      before={t('year.before')}
      after={t('year.after')}
      canGoBack={year > FIRST_YEAR}
      canGoOn={year <= yearOf(thisMonth())}
      onStep={(step) => {
        onChange(year + step);
      }}
    />
  );
}

/** The twelve months of the year, each with where it stands. */
export function MonthStrip({
  year,
  current,
  stateOf,
  onChoose,
}: {
  year: number;
  current: string;
  stateOf: (period: string) => { text: string; tone?: 'ok' | 'warn' | undefined };
  onChoose: (period: string) => void;
}) {
  const t = useT();
  const { month, shortMonth } = useCalendar();
  return (
    <div
      role="group"
      aria-label={t('month.label')}
      className="grid grid-cols-6 border-y border-ink lg:grid-cols-12"
    >
      {monthsOf(year).map((period) => {
        const active = period === current;
        const { text, tone } = stateOf(period);
        return (
          <button
            key={period}
            type="button"
            aria-pressed={active}
            aria-label={`${month(period)}, ${text}`}
            onClick={() => {
              onChoose(period);
            }}
            className={cx(
              'min-w-0 border-s border-rule px-2.5 py-1.5 text-start -outline-offset-4! nth-[6n+1]:border-s-0 lg:nth-[7]:border-s',
              active ? 'bg-ink text-sheet focus-visible:outline-bl!' : 'hover:bg-well',
              !active && (tone === 'ok' ? 'text-ok' : tone === 'warn' ? 'text-warn' : 'text-ink2'),
            )}
          >
            <span className="block truncate text-[14px] font-medium first-letter:uppercase">
              {shortMonth(period)}
            </span>
            <span className="block truncate text-label">{text}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Fetches a file and hands it to the browser, which knows where this person keeps downloads. */
export function useDownload() {
  const toast = useToast();
  const problemText = useProblemText();
  const [busy, setBusy] = useState(false);
  const download = async (endpoint: Endpoint & { download?: true }, id: string) => {
    setBusy(true);
    try {
      const file = (await call(endpoint, { params: { id } } as never)) as {
        name: string;
        mimeType: string;
        bytes: Uint8Array<ArrayBuffer>;
      };
      const address = URL.createObjectURL(new Blob([file.bytes], { type: file.mimeType }));
      const link = document.createElement('a');
      link.href = address;
      link.download = file.name;
      link.click();
      URL.revokeObjectURL(address);
    } catch (error) {
      toast(problemText(error), 'bad');
    } finally {
      setBusy(false);
    }
  };
  return { download, busy };
}

/** Says what a check found, from its code and figures. */
export function useIssueText() {
  const t = useT();
  const { month } = useCalendar();
  const { locale } = useLocale();
  const word = (key: string, fallback: string) => (t.has(key) ? t(key) : fallback);
  const fieldName = (field: string) => word(`missing.${field}`, field);
  return {
    fieldName,
    text: ({ code, params = {} }: Pick<api.HrIssue, 'code' | 'params'>): string => {
      switch (code) {
        case 'formula_error':
          return t('issue.formula_error', {
            code: params.rubrique ?? '',
            reason: word(`formula.${params.reason ?? ''}`, params.reason ?? ''),
          });
        case 'missing_punches':
          return t('issue.missing_punches', { count: Number(params.count ?? 0) });
        case 'below_minimum_wage':
          return t('issue.below_minimum_wage', { amount: formatAmount(params.minimum ?? '0') });
        case 'net_to_recover':
          return t('issue.net_to_recover', { amount: formatAmount(params.amount ?? '0') });
        case 'commissions_unpaid':
          return t('issue.commissions_unpaid', { amount: formatAmount(params.amount ?? '0') });
        case 'contract_changed':
        case 'contract_ended':
          return t(`issue.${code}`, { date: params.date ? formatDate(params.date) : '' });
        case 'missing_field':
        case 'employer_missing_field':
          return t(`issue.${code}`, { field: fieldName(params.field ?? '') });
        case 'month_missing': {
          const months = (params.months ?? '').split(/[ ,]+/).filter(Boolean);
          return t('issue.month_missing', {
            months: months
              .map((item) => (/^\d{4}-\d{2}$/.test(item) ? month(item) : item))
              .join(locale === 'ar' ? '، ' : ', '),
          });
        }
        default:
          return word(`issue.${code}`, code);
      }
    },
  };
}

/** The legal ruleset may name a contribution that these screens do not know yet. */
export function useSchemeName() {
  const t = useT();
  return (scheme: string): string => {
    const key = `scheme.${scheme}`;
    return t.has(key) ? t(key) : scheme;
  };
}

/** Issues as checks, the blocking ones first, each with a way to the person concerned. */
export function useChecks() {
  const t = useT();
  const { text } = useIssueText();
  return (issues: readonly api.HrIssue[], action?: (issue: api.HrIssue) => ReactNode): Check[] =>
    [...issues]
      .sort((a, b) => Number(b.severity === 'BLOCKING') - Number(a.severity === 'BLOCKING'))
      .map((issue, index) => ({
        key: `${issue.code}-${issue.employeeId ?? ''}-${index}`,
        tone: issue.severity === 'BLOCKING' ? 'bad' : 'warn',
        toneLabel: t(issue.severity === 'BLOCKING' ? 'check.blocking' : 'check.warning'),
        text: issue.employeeName ? <bdi>{issue.employeeName}</bdi> : text(issue),
        ...(issue.employeeName ? { hint: text(issue) } : {}),
        ...(action ? { action: action(issue) } : {}),
      }));
}

/** A long list shown a part at a time: 300 rows of figures would slow every keystroke. */
export function useFirst<Item>(items: readonly Item[] | undefined, step = 60) {
  const [count, setCount] = useState(step);
  return {
    shown: items?.slice(0, count),
    more: (items?.length ?? 0) > count,
    showMore: () => {
      setCount(count + step);
    },
  };
}

/** Back and forward keys. They point the way the page reads. */
export function useArrows(): { before: string; after: string } {
  const { locale } = useLocale();
  const [before, after] =
    locale === 'ar' ? ['Alt+ArrowRight', 'Alt+ArrowLeft'] : ['Alt+ArrowLeft', 'Alt+ArrowRight'];
  return { before, after };
}
