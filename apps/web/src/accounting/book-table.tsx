import { cx, Link, LoadingLine } from '@zaki/ui';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

export interface BookColumn<Row> {
  key: string;
  header: ReactNode;
  share?: number;
  figure?: boolean;
  cell: (row: Row) => ReactNode;
  /** The total under the column. */
  foot?: ReactNode;
  /** The first column of a pair such as debit and credit: a rule on its side. */
  opens?: boolean;
}
export type RowLevel = 'line' | 'total' | 'heading';

const LEVEL: Record<RowLevel, string> = {
  line: 'bg-sheet hover:bg-well',
  total: 'bg-well font-semibold',
  heading: 'bg-sheet font-semibold',
};
const ROW = 34;

/**
 * A page of an accounting book: columns in pairs under a common heading, subtotals among the
 * lines and the totals at the foot. Only the lines near the window exist once there are many.
 */
export function BookTable<Row>({
  label,
  columns,
  groups,
  rows,
  rowKey,
  rowHref,
  rowLevel,
  loading = false,
  minWidth = 860,
  whole = false,
  before,
}: {
  label: string;
  columns: readonly BookColumn<Row>[];
  /** Headings over several columns. `span` counts columns; no label leaves them bare. */
  groups?: readonly { key: string; label?: ReactNode; span: number }[];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  rowHref?: (row: Row) => string | undefined;
  rowLevel?: (row: Row) => RowLevel;
  loading?: boolean;
  minWidth?: number;
  /** For paper: every line, whatever the window. */
  whole?: boolean;
  /** A line above the others, such as the balance brought forward. */
  before?: ReactNode;
}) {
  const body = useRef<HTMLTableSectionElement>(null);
  const [offset, setOffset] = useState(0);
  const many = !whole && rows.length > 100;
  useLayoutEffect(() => {
    if (body.current) setOffset(body.current.getBoundingClientRect().top + window.scrollY);
  }, [many]);
  const virtual = useWindowVirtualizer({
    count: many ? rows.length : 0,
    estimateSize: () => ROW,
    overscan: 16,
    scrollMargin: offset,
  });
  const items = virtual.getVirtualItems();
  const top = many ? (items[0]?.start ?? offset) - offset : 0;
  const bottom = many ? virtual.getTotalSize() - ((items.at(-1)?.end ?? offset) - offset) : 0;
  const shown = many ? items.flatMap(({ index }) => rows[index] ?? []) : rows;

  const total = columns.reduce((sum, column) => sum + (column.share ?? 1), 0);
  const edge = (column: BookColumn<Row>) => cx(column.opens && 'border-s border-s-rule');
  const hasFoot = columns.some(({ foot }) => foot !== undefined);

  const moveFocus = (event: KeyboardEvent<HTMLTableSectionElement>) => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0 || !(event.target instanceof HTMLAnchorElement)) return;
    const links = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>('a[data-row-link]')];
    const next = links[links.indexOf(event.target) + step];
    if (!next) return;
    event.preventDefault();
    next.focus();
  };

  return (
    <div className="relative">
      {!whole && <LoadingLine active={loading} />}
      <div className={cx('relative', !whole && 'overflow-x-auto')} tabIndex={-1}>
        <table
          aria-label={label}
          aria-busy={loading}
          className="w-full table-fixed border-separate border-spacing-0"
          style={whole ? undefined : { minInlineSize: minWidth }}
        >
          <colgroup>
            {columns.map((column) => (
              <col key={column.key} style={{ width: `${((column.share ?? 1) / total) * 100}%` }} />
            ))}
          </colgroup>
          <thead>
            {groups && (
              <tr>
                {groups.map((group) => (
                  <th
                    key={group.key}
                    scope="colgroup"
                    colSpan={group.span}
                    className={cx(
                      'h-[28px] border-t border-ink px-2 text-label font-semibold',
                      group.label != null && 'border-s border-s-rule text-center',
                    )}
                  >
                    {group.label}
                  </th>
                ))}
              </tr>
            )}
            <tr>
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={cx(
                    'h-[30px] truncate border-b border-ink px-2 text-label font-medium text-ink2',
                    !groups && 'border-t',
                    column.figure ? 'figure-cell' : 'text-start',
                    edge(column),
                  )}
                >
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody ref={body} onKeyDown={moveFocus}>
            {before}
            {top > 0 && (
              <tr aria-hidden>
                <td colSpan={columns.length} style={{ blockSize: top }} />
              </tr>
            )}
            {shown.map((row) => {
              const level = rowLevel?.(row) ?? 'line';
              const href = rowHref?.(row);
              return (
                <tr
                  key={rowKey(row)}
                  className={cx(
                    'relative break-inside-avoid has-focus-visible:bg-carbon-wash',
                    LEVEL[level],
                  )}
                >
                  {columns.map((column, index) => (
                    <td
                      key={column.key}
                      className={cx(
                        'truncate border-b border-rule2 px-2',
                        whole ? 'h-[25px]' : 'h-[34px]',
                        column.figure && cx('figure-cell', !whole && 'text-figure'),
                        edge(column),
                      )}
                    >
                      {index === 0 && href ? (
                        <Link
                          href={href}
                          data-row-link=""
                          className="after:absolute after:inset-0 focus-visible:outline-none"
                        >
                          {column.cell(row)}
                        </Link>
                      ) : (
                        column.cell(row)
                      )}
                    </td>
                  ))}
                </tr>
              );
            })}
            {bottom > 0 && (
              <tr aria-hidden>
                <td colSpan={columns.length} style={{ blockSize: bottom }} />
              </tr>
            )}
          </tbody>
          {hasFoot && (
            // On paper the totals belong to the end of the book, not to the foot of every page.
            <tfoot className={cx(whole && 'table-row-group')}>
              <tr className="font-semibold">
                {columns.map((column) => (
                  <td
                    key={column.key}
                    className={cx(
                      'h-10 border-t-2 border-ink px-2',
                      column.figure && cx('figure-cell', !whole && 'text-figure'),
                      edge(column),
                    )}
                  >
                    {column.foot}
                  </td>
                ))}
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}
