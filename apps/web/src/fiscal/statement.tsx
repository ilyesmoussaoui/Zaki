import { Amount, cx, EmptyState, Figure, Lanes, SearchField, type Column } from '@zaki/ui';
import type { api } from '@zaki/contracts';
import { useDeferredValue, useState, type ReactNode } from 'react';
import { PagedTable, type Pages } from '../shared/ledger.js';
import { useT } from './messages.js';
import type { StatementRow, YearStatement } from './types.js';

export type Filter = 'ALL' | 'TO_CORRECT' | 'TO_CHECK';
export interface RowQuery {
  filter: Filter;
  q?: string;
}

/** A missing identity, written where the number should be. */
const IN_CELL: Readonly<Record<string, 'nif' | 'rc' | 'ai' | 'dgi'>> = {
  NIF_MISSING: 'nif',
  RC_MISSING: 'rc',
  AI_MISSING: 'ai',
  DGI_NUMBER_MISSING: 'dgi',
};

/** What a list of filters asks from the API. Lives with the screen, so the checks can set it. */
export function useRowQuery() {
  const [filter, setFilter] = useState<Filter>('ALL');
  const [typed, setTyped] = useState('');
  const q = useDeferredValue(typed.trim());
  return { filter, setFilter, typed, setTyped, query: { filter, ...(q ? { q } : {}) } };
}
export type RowFilters = ReturnType<typeof useRowQuery>;

/** Opens the lines behind a check, for the checks about a client's identity. */
export const showLines =
  ({ setFilter }: RowFilters) =>
  (check: api.DeclarationCheck): (() => void) | null =>
    /^(NIF|RC|AI|NAME|ADDRESS|DGI_NUMBER|IDENTITY|NEGATIVE)_/.test(check.code)
      ? () => {
          setFilter(check.severity === 'BLOCKER' ? 'TO_CORRECT' : 'TO_CHECK');
        }
      : null;

/** The lines as they will be declared, each with what is wrong with it. */
export function StatementLines({
  label,
  summary,
  filters,
  pages,
  invoices = false,
  suppliers = false,
  empty,
}: {
  label: string;
  summary: Pick<YearStatement, 'rows' | 'toCorrect' | 'toCheck'> | undefined;
  filters: RowFilters;
  pages: Pages<StatementRow>;
  /** One line per invoice instead of one per client. */
  invoices?: boolean;
  suppliers?: boolean;
  empty: ReactNode;
}) {
  const t = useT();
  const { filter, setFilter, typed, setTyped } = filters;
  const number = (key: 'nif' | 'rc' | 'ai' | 'dgi', header: string, share: number) => ({
    key,
    header,
    share,
    cell: (row: StatementRow) => {
      const value = key === 'dgi' ? row.dgiRegistrationNo : row[key];
      if (value) return <Figure>{value}</Figure>;
      const issue = row.issues.find((item) => IN_CELL[item.code] === key);
      return (
        issue && (
          <span
            className={cx(
              'text-label font-medium',
              issue.severity === 'BLOCKER' ? 'text-stamp' : 'text-warn',
            )}
          >
            {t(`cell.${key}`)}
          </span>
        )
      );
    },
  });
  const columns: Column<StatementRow>[] = [
    {
      key: 'name',
      header: t(suppliers ? 'statement.supplier' : 'statement.client'),
      share: invoices ? 22 : 25,
      cell: (row) => {
        const notes = row.issues.filter((issue) => !(issue.code in IN_CELL));
        const blocking = notes.some((issue) => issue.severity === 'BLOCKER');
        return (
          <span className="block py-1 leading-snug">
            <span className="block truncate">
              <bdi>{row.name || t('statement.noName')}</bdi>
            </span>
            <span
              className={cx(
                'block truncate text-label font-normal',
                notes.length === 0 ? 'text-ink2' : blocking ? 'text-stamp' : 'text-warn',
              )}
            >
              {notes.length === 0 ? (
                <bdi>{row.address}</bdi>
              ) : (
                notes
                  .map(({ code }) => {
                    const key = `issue.${code}`;
                    return t.has(key) ? t(key) : code;
                  })
                  .join(', ')
              )}
            </span>
          </span>
        );
      },
    },
    ...(invoices
      ? [
          {
            key: 'invoice',
            header: t('statement.invoice'),
            share: 12.5,
            cell: (row: StatementRow) =>
              row.documentNumber && <Figure>{row.documentNumber}</Figure>,
          },
        ]
      : []),
    number('nif', t('legal.nif'), 15.5),
    ...(suppliers ? [] : [number('rc', t('legal.rc'), 13)]),
    // The monthly client statement asks for the DGI number, where the annual one has the AI.
    ...(suppliers
      ? []
      : [invoices ? number('dgi', t('statement.dgi'), 9.5) : number('ai', t('legal.ai'), 11.5)]),
    {
      key: 'ht',
      header: t('statement.ht'),
      figure: true,
      share: 13,
      cell: (row) => <Amount value={row.ht} />,
    },
    {
      key: 'tva',
      header: t('statement.tva'),
      figure: true,
      share: 12.5,
      cell: (row) => <Amount value={row.tva} />,
    },
  ];
  return (
    <>
      <Lanes<Filter>
        label={t('statement.filter')}
        value={filter}
        onChange={setFilter}
        lanes={[
          {
            key: 'ALL',
            label: t(invoices ? 'statement.allInvoices' : 'statement.allClients'),
            count: summary?.rows,
          },
          { key: 'TO_CORRECT', label: t('statement.toCorrect'), count: summary?.toCorrect },
          { key: 'TO_CHECK', label: t('statement.toCheck'), count: summary?.toCheck },
        ]}
      />
      <div className="pb-8">
        <div className="flex px-6 py-3">
          <SearchField label={t('statement.search')} value={typed} onChange={setTyped} />
        </div>
        <PagedTable
          pages={pages}
          flush
          minWidth={invoices ? 1000 : 950}
          label={label}
          columns={columns}
          rowKey={(row) => String(row.lineNo)}
          rowHref={(row) =>
            row.partnerId
              ? `${suppliers ? '/purchases/suppliers' : '/clients/directory'}/${row.partnerId}`
              : undefined
          }
          rowTone={(row) =>
            row.issues.some((issue) => issue.severity === 'BLOCKER')
              ? 'bad'
              : row.issues.length > 0
                ? 'warn'
                : undefined
          }
          empty={
            typed.trim() || filter !== 'ALL' ? (
              <div className="px-6">
                <EmptyState title={t('statement.noneFound')} />
              </div>
            ) : (
              <div className="px-6">{empty}</div>
            )
          }
        />
      </div>
    </>
  );
}
