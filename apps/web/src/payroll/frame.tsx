import type { api, Endpoint } from '@zaki/contracts';
import {
  allows,
  CLIENT_SECTIONS,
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
import { useCalendar } from '../shared/calendar.js';
import { useT } from './messages.js';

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
