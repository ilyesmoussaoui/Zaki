import {
  Button,
  Chip,
  cx,
  Figure,
  Highlight,
  Lookup,
  useProblemText,
  useToast,
  type LookupColumn,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { formatAmount } from '@zaki/i18n';
import { useMemo, useState, type ReactNode, type Ref } from 'react';
import { call, useApi } from '../api.js';
import { isNegative, isZero } from '../decimal.js';
import { fold } from '../messages.js';
import { useNames } from '../shared/names.js';
import { useT } from './messages.js';
import type { Range } from './range.js';

/** An empty side of an entry stays empty: a column of zeros hides the figures. */
export function Money({ value, className }: { value: string; className?: string }) {
  if (isZero(value)) return null;
  return <Figure className={cx(className)}>{formatAmount(value)}</Figure>;
}

/** `12 500,00 D`: a balance has a side, not a sign. */
export function Balance({ value, className }: { value: string; className?: string }) {
  const t = useT();
  if (isZero(value)) return <Figure className={cx('text-ink3', className)}>0,00</Figure>;
  return (
    <span className={cx('whitespace-nowrap', className)}>
      <Figure>{formatAmount(value.replace(/^-/, ''))}</Figure>
      <span className="ms-1.5 text-label font-medium text-ink2">
        {t(isNegative(value) ? 'side.c' : 'side.d')}
      </span>
    </span>
  );
}

/**
 * Text that may be cut. It loses its own end, also when French stands in an Arabic page, where
 * the browser would otherwise hide the beginning.
 */
export function Clip({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <span
      dir="auto"
      className={cx('block min-w-0 truncate text-left [html[dir=rtl]_&]:text-right', className)}
    >
      {children}
    </span>
  );
}

export function AccountName({ account }: { account: Api.AccountRef }) {
  const name = useNames();
  return (
    <>
      <Figure className="font-semibold">{account.code}</Figure>{' '}
      <span className="ms-1">
        <bdi>{name(account.nameFr, account.nameAr)}</bdi>
      </span>
    </>
  );
}

export const STATUS_TONE = { OPEN: 'mute', CLOSED: 'sel', LOCKED: 'ok' } as const;
export function PeriodChip({ status }: { status: Api.PeriodStatus }) {
  const t = useT();
  return <Chip tone={STATUS_TONE[status]}>{t(`periods.${status}`)}</Chip>;
}
export function ProvisionalChip({ provisional }: { provisional: boolean }) {
  const t = useT();
  return (
    <Chip tone={provisional ? 'warn' : 'ok'}>
      {t(provisional ? 'state.provisional' : 'state.final')}
    </Chip>
  );
}

/** Every account of the chart that can be chosen, by number first, then by any word. */
export function useAccountSearch(typed: string, keep: (account: Api.GlAccount) => boolean) {
  const chart = useApi(api.glAccounts.list, {});
  const name = useNames();
  const found = useMemo(() => {
    const q = fold(typed.trim());
    if (q === '') return undefined;
    const words = q.split(/\s+/);
    const all = (chart.data?.items ?? []).filter((account) => !account.archived && keep(account));
    if (/^\d+$/.test(q)) return all.filter(({ code }) => code.startsWith(q)).slice(0, 40);
    return all
      .filter((account) => {
        const text = fold(`${account.nameFr} ${account.nameAr ?? ''}`);
        return words.every((word) => text.includes(word));
      })
      .slice(0, 40);
  }, [chart.data, typed, keep]);
  return { found, loading: chart.isPending, name };
}

const postable = (account: Api.GlAccount) => account.isPostable;
export const anyAccount = () => true;

export function AccountPicker({
  label,
  keep = postable,
  onChoose,
  onLeave,
  autoFocus = false,
  inputRef,
  inputClass,
}: {
  label: string;
  keep?: (account: Api.GlAccount) => boolean;
  onChoose: (account: Api.GlAccount) => void;
  onLeave?: () => void;
  autoFocus?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  inputClass?: string;
}) {
  const t = useT();
  const [typed, setTyped] = useState('');
  const { found, loading, name } = useAccountSearch(typed, keep);
  const columns: LookupColumn<Api.GlAccount>[] = [
    {
      key: 'code',
      header: t('col.account'),
      width: '90px',
      cell: (account) => <Figure className="font-semibold">{account.code}</Figure>,
    },
    {
      key: 'name',
      header: t('col.name'),
      width: 'minmax(0,1fr)',
      cell: (account, query) => (
        <Highlight text={name(account.nameFr, account.nameAr)} query={query} />
      ),
    },
  ];
  return (
    <Lookup
      label={label}
      placeholder={label}
      typed={typed}
      onType={setTyped}
      items={found}
      loading={loading}
      itemKey={(account) => account.id}
      columns={columns}
      autoFocus={autoFocus}
      {...(inputRef ? { inputRef } : {})}
      {...(inputClass ? { inputClass } : {})}
      {...(onLeave ? { onLeave } : {})}
      onChoose={(account) => {
        setTyped('');
        onChoose(account);
      }}
      empty={t('account.none')}
    />
  );
}

/** Saves the file the API prepares. */
export function useExport() {
  const toast = useToast();
  const problem = useProblemText();
  const [busy, setBusy] = useState<string | null>(null);
  const save = async (
    kind: 'entries' | 'ledger' | 'trial-balance' | 'journal-totals',
    range: Range,
  ) => {
    setBusy(kind);
    try {
      const { fileName, content } = await call(api.accountingExports.get, {
        params: { kind },
        query: { from: range.from, to: range.to },
      });
      const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast(problem(error), 'bad');
    } finally {
      setBusy(null);
    }
  };
  return { save, busy };
}

export function ExportButton({
  kind,
  range,
  children,
}: {
  kind: 'entries' | 'ledger' | 'trial-balance' | 'journal-totals';
  range: Range;
  children?: ReactNode;
}) {
  const t = useT();
  const { save, busy } = useExport();
  return (
    <Button busy={busy !== null} onClick={() => void save(kind, range)}>
      {children ?? t('action.export')}
    </Button>
  );
}
