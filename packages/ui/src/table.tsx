import type { KeyboardEvent, ReactNode } from 'react';
import { cx } from './cx.js';
import { LoadingLine } from './feedback.js';
import { Link } from './link.js';

export interface Column<Row> {
  key: string;
  header: ReactNode;
  cell: (row: Row) => ReactNode;
  /** A share of the width, not pixels: when a column is absent, the others take its place. */
  share?: number;
  /** Right-aligned in both languages, so the decimals line up. */
  figure?: boolean;
  /** Stays in view at the end of the line while a narrow window scrolls the others. */
  pinned?: boolean;
}

const PINNED =
  'sticky end-0 z-1 bg-inherit max-[1100px]:border-s max-[1100px]:border-s-ink3 max-[1100px]:ps-2!';

const ROW_TONE = {
  bad: 'bg-stamp-wash',
  warn: 'bg-warn-wash',
  plain: 'bg-sheet hover:bg-well',
} as const;

/**
 * A ledger list. The first column is the link of the row; arrows move between rows and Enter
 * opens one. Previous rows stay while new ones load.
 */
export function DataTable<Row>({
  label,
  columns,
  rows,
  rowKey,
  rowHref,
  rowTone,
  loading = false,
  empty,
  minWidth = 720,
  flush = false,
}: {
  label: string;
  columns: readonly Column<Row>[];
  rows: readonly Row[] | undefined;
  rowKey: (row: Row) => string;
  rowHref?: (row: Row) => string | undefined;
  /** Washes a row that needs a hand. The cell must also say why, in words. */
  rowTone?: (row: Row) => 'bad' | 'warn' | undefined;
  loading?: boolean;
  empty: ReactNode;
  minWidth?: number;
  /** Runs to the edges of the sheet, so that a washed row does too. */
  flush?: boolean;
}) {
  const edges = flush ? 'first:ps-6 last:pe-6' : 'first:ps-0 last:pe-0';
  const total = columns.reduce((sum, column) => sum + (column.share ?? 1), 0);

  const moveFocus = (event: KeyboardEvent<HTMLTableSectionElement>) => {
    const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (step === 0 || !(event.target instanceof HTMLAnchorElement)) return;
    const links = [...event.currentTarget.querySelectorAll<HTMLAnchorElement>('a[data-row-link]')];
    const next = links[links.indexOf(event.target) + step];
    if (!next) return;
    event.preventDefault();
    next.focus();
  };

  if (rows?.length === 0 && !loading) return <>{empty}</>;
  return (
    <div className="relative">
      <LoadingLine active={loading} />
      {/* `relative` keeps hidden labels inside the scrolling box: outside it they widen the page. */}
      <div className="relative overflow-x-auto" tabIndex={-1}>
        <table
          aria-label={label}
          aria-busy={loading}
          className="w-full table-fixed border-separate border-spacing-0"
          style={{ minInlineSize: minWidth }}
        >
          <colgroup>
            {columns.map((column) => (
              <col key={column.key} style={{ width: `${((column.share ?? 1) / total) * 100}%` }} />
            ))}
          </colgroup>
          <thead>
            <tr className="bg-sheet">
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={cx(
                    'h-[30px] truncate border-y border-ink px-2 text-label font-medium text-ink2',
                    edges,
                    column.figure ? 'figure-cell' : 'text-start',
                    column.pinned && PINNED,
                  )}
                >
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody onKeyDown={moveFocus}>
            {(rows ?? []).map((row) => (
              <tr
                key={rowKey(row)}
                className={cx(
                  'relative has-focus-visible:bg-carbon-wash',
                  ROW_TONE[rowTone?.(row) ?? 'plain'],
                )}
              >
                {columns.map((column, index) => (
                  <td
                    key={column.key}
                    className={cx(
                      'h-11 truncate border-b border-rule2 px-2',
                      edges,
                      column.figure && 'figure-cell text-figure',
                      column.pinned && PINNED,
                    )}
                  >
                    {index === 0 && rowHref?.(row) ? (
                      <Link
                        href={rowHref(row) ?? ''}
                        data-row-link=""
                        className="font-semibold after:absolute after:inset-0 focus-visible:outline-none"
                      >
                        {column.cell(row)}
                      </Link>
                    ) : (
                      column.cell(row)
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
