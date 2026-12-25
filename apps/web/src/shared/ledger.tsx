import { Button, DataTable, ErrorNotice, type Column } from '@zaki/ui';
import type { ReactNode } from 'react';
import { useT } from '../messages.js';

/** A page that is one white sheet: its name, what filters it, its lines. */
export function LedgerPage({
  title,
  hint,
  action,
  filters,
  children,
}: {
  title: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
  filters?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex-1 bg-sheet px-6 pt-5 pb-8">
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-2">
        <div className="min-w-0">
          <h1 className="text-title">{title}</h1>
          {hint && <p className="mt-1 max-w-[70ch] text-ink2">{hint}</p>}
        </div>
        {action}
      </div>
      <div className="my-4 flex flex-wrap items-center gap-3">{filters}</div>
      {children}
    </div>
  );
}

/** What `useApiPages` answers, as far as a list needs it. */
export interface Pages<Row> {
  items: readonly Row[] | undefined;
  error: Error | null;
  isFetching: boolean;
  isFetchingNextPage: boolean;
  hasNextPage: boolean;
  refetch: () => unknown;
  fetchNextPage: () => unknown;
}

/** The lines of a list that arrive page by page, with its failure and its next page. */
export function PagedTable<Row>({
  pages,
  ...table
}: {
  pages: Pages<Row>;
  label: string;
  columns: readonly Column<Row>[];
  rowKey: (row: Row) => string;
  rowHref?: (row: Row) => string | undefined;
  rowTone?: (row: Row) => 'bad' | 'warn' | undefined;
  empty: ReactNode;
  minWidth?: number;
  flush?: boolean;
}) {
  const t = useT();
  if (pages.error) return <ErrorNotice error={pages.error} onRetry={() => void pages.refetch()} />;
  return (
    <>
      <DataTable {...table} rows={pages.items} loading={pages.isFetching} />
      {pages.hasNextPage && (
        <Button
          className={table.flush ? 'ms-6 mt-4' : 'mt-4'}
          busy={pages.isFetchingNextPage}
          onClick={() => void pages.fetchNextPage()}
        >
          {t('action.loadMore')}
        </Button>
      )}
    </>
  );
}

/** A filter that is one choice among many, shown as a plain list. */
export function FilterSelect<Value extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: Value;
  options: readonly { value: Value; label: string }[];
  onChange: (value: Value) => void;
}) {
  return (
    <select
      aria-label={label}
      className="h-(--control) max-w-[240px] rounded-paper border border-ink3 bg-sheet px-2.5"
      value={value}
      onChange={(event) => {
        const chosen = options.find((option) => option.value === event.target.value);
        if (chosen) onChange(chosen.value);
      }}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
