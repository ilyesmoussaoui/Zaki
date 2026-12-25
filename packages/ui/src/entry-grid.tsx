import {
  memo,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { cx } from './cx.js';

export interface EntryColumn<Row> {
  key: string;
  header: ReactNode;
  /** A share of the width, not pixels: when a column is absent, the others take its place. */
  share?: number;
  figure?: boolean;
  cell: (row: Row, index: number) => ReactNode;
  /** Typed in place. */
  edit?: {
    label: (row: Row) => string;
    /** The value as a person would type it. */
    value: (row: Row) => string;
    /** Returns false when the text is not acceptable: the cell keeps it and says so. */
    commit: (row: Row, typed: string) => boolean;
    /** Digits and separators, or free text. */
    numeric?: boolean;
    enabled?: (row: Row) => boolean;
  };
  /** Opens a list instead, on Enter or a click. */
  pick?: { label: (row: Row) => string; open: (row: Row) => void; enabled?: (row: Row) => boolean };
}

export type RowTone = 'warn' | 'ok' | 'bad';
const TONE: Record<RowTone, string> = {
  warn: 'bg-warn-wash',
  ok: 'bg-ok-wash',
  bad: 'bg-stamp-wash',
};

const CELL = 'data-cell';

/** Moves the cursor to a cell that may only exist after the next render. */
export function useCellFocus() {
  const container = useRef<HTMLDivElement>(null);
  const wanted = useRef<{ row: string; column?: string | undefined } | null>(null);
  const attempt = useCallback(() => {
    if (!wanted.current || !container.current) return;
    const { row, column } = wanted.current;
    const line = container.current.querySelector(`[data-row="${CSS.escape(row)}"]`);
    const cell = line?.querySelector<HTMLElement>(
      column ? `[${CELL}="${CSS.escape(column)}"]` : `[${CELL}]`,
    );
    if (!cell) return;
    wanted.current = null;
    cell.focus();
  }, []);
  useLayoutEffect(attempt);
  const focusCell = useCallback(
    (row: string, column?: string) => {
      wanted.current = { row, column };
      attempt();
    },
    [attempt],
  );
  return { container, focusCell };
}

/**
 * The lines of a document, filled without a mouse.
 *
 * - Enter confirms a cell and goes to the next; after the last one it asks for a new line.
 * - The up and down arrows stay in the column.
 * - A cell opens with its content selected, so typing replaces it. Delete, before anything is
 *   typed, takes the whole line away.
 */
export function EntryGrid<Row>({
  label,
  columns,
  rows,
  rowKey,
  rowTone,
  container,
  onCurrent,
  onRemove,
  onEnd,
  entry,
  minWidth = 860,
}: {
  label: string;
  columns: readonly EntryColumn<Row>[];
  rows: readonly Row[];
  rowKey: (row: Row) => string;
  rowTone?: (row: Row) => RowTone | undefined;
  container: React.RefObject<HTMLDivElement | null>;
  onCurrent?: (row: Row | null) => void;
  /** Absent on a document that cannot change. */
  onRemove?: (row: Row) => void;
  /** After the last cell: the cursor belongs to the next line. */
  onEnd?: () => void;
  /** The line being added, under the others. */
  entry?: ReactNode;
  minWidth?: number;
}) {
  const total = columns.reduce((sum, column) => sum + (column.share ?? 1), 0);

  const onKeyDown = (event: KeyboardEvent<HTMLTableSectionElement>) => {
    const cell = event.target instanceof HTMLElement ? event.target : null;
    const line = cell?.closest<HTMLElement>('[data-row]');
    if (!cell?.hasAttribute(CELL) || !line) return;
    const lines = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-row]')];
    if (event.key === 'Enter') {
      const cells = [...event.currentTarget.querySelectorAll<HTMLElement>(`[${CELL}]`)];
      // A list opens from its cell with Enter; Tab passes over it.
      if (cell instanceof HTMLButtonElement && !event.shiftKey) return;
      event.preventDefault();
      if (cell instanceof HTMLInputElement && !confirmCell(cell)) return;
      const beside = cells[cells.indexOf(cell) + (event.shiftKey ? -1 : 1)];
      if (beside && (event.shiftKey || line.contains(beside))) beside.focus();
      else if (!event.shiftKey) {
        // Typing goes on in the first field further down. A line without one, such as free goods,
        // is passed over: on its list button, the next reference would open the list instead.
        const below = lines
          .slice(lines.indexOf(line) + 1)
          .map((next) => next.querySelector<HTMLElement>(`input[${CELL}]`))
          .find((field) => field !== null);
        if (below) below.focus();
        else onEnd?.();
      }
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const other = lines[lines.indexOf(line) + (event.key === 'ArrowDown' ? 1 : -1)];
      const name = cell.getAttribute(CELL) ?? '';
      const target =
        other?.querySelector<HTMLElement>(`[${CELL}="${CSS.escape(name)}"]`) ??
        other?.querySelector<HTMLElement>(`[${CELL}]`);
      if (target) target.focus();
      else if (event.key === 'ArrowDown') onEnd?.();
    } else if (event.key === 'Delete' && onRemove && cell.dataset.typed !== 'true') {
      const row = rows.find((candidate) => rowKey(candidate) === line.dataset.row);
      if (row === undefined) return;
      event.preventDefault();
      onRemove(row);
      const near = lines[lines.indexOf(line) + 1] ?? lines[lines.indexOf(line) - 1];
      const target = near?.querySelector<HTMLElement>(
        `[${CELL}="${CSS.escape(cell.getAttribute(CELL) ?? '')}"]`,
      );
      if (target) target.focus();
      else onEnd?.();
    }
  };

  return (
    <div ref={container}>
      <div className="relative overflow-x-auto">
        <table
          aria-label={label}
          className="w-full table-fixed border-separate border-spacing-0"
          style={{ minInlineSize: minWidth }}
        >
          <colgroup>
            {columns.map((column) => (
              <col key={column.key} style={{ width: `${((column.share ?? 1) / total) * 100}%` }} />
            ))}
          </colgroup>
          <thead>
            <tr>
              {columns.map((column) => (
                <th
                  key={column.key}
                  scope="col"
                  className={cx(
                    'h-[30px] truncate border-y border-ink px-2 text-label font-medium text-ink2 first:ps-5 last:pe-5',
                    column.figure ? 'figure-cell' : 'text-start',
                  )}
                >
                  {column.header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody
            onKeyDown={onKeyDown}
            onFocus={(event) => {
              const id = event.target.closest<HTMLElement>('[data-row]')?.dataset.row;
              onCurrent?.(rows.find((row) => rowKey(row) === id) ?? null);
            }}
          >
            {rows.map((row, index) => (
              <EntryRow
                key={rowKey(row)}
                id={rowKey(row)}
                row={row}
                index={index}
                columns={columns as readonly EntryColumn<unknown>[]}
                tone={rowTone?.(row)}
              />
            ))}
          </tbody>
        </table>
      </div>
      {/* Outside the scrolling box, which would cut off its search list. */}
      {entry && <div className="border-y-2 border-carbon">{entry}</div>}
    </div>
  );
}

/** Asks the cell to confirm what was typed. The answer comes back on the event. */
const CONFIRM = 'zaki:confirm';
const confirmCell = (cell: HTMLInputElement): boolean =>
  cell.dispatchEvent(new CustomEvent(CONFIRM, { cancelable: true }));

const EntryRow = memo(function EntryRow({
  id,
  row,
  index,
  columns,
  tone,
}: {
  id: string;
  row: unknown;
  index: number;
  columns: readonly EntryColumn<unknown>[];
  tone: RowTone | undefined;
}) {
  return (
    <tr data-row={id} className={cx('group', tone ? TONE[tone] : 'bg-sheet')}>
      {columns.map((column) => {
        const { edit, pick } = column;
        const typed = edit && (edit.enabled?.(row) ?? true);
        const picked = pick && (pick.enabled?.(row) ?? true);
        return (
          <td
            key={column.key}
            className={cx(
              'h-(--row) truncate border-b border-rule2 px-2 group-focus-within:border-b-carbon group-focus-within:shadow-[inset_0_1px_var(--carbon),inset_0_-1px_var(--carbon)] first:ps-5 last:pe-5',
              column.figure && 'figure-cell text-figure',
              (typed ?? picked) && 'px-0!',
            )}
          >
            {edit && typed ? (
              <EntryCell
                name={column.key}
                label={edit.label(row)}
                value={edit.value(row)}
                shown={column.cell(row, index)}
                numeric={edit.numeric ?? false}
                figure={column.figure ?? false}
                commit={(text) => edit.commit(row, text)}
              />
            ) : pick && picked ? (
              <button
                type="button"
                {...{ [CELL]: column.key }}
                aria-label={pick.label(row)}
                className="h-(--row) w-full truncate px-2 text-start -outline-offset-2! hover:underline"
                onClick={() => {
                  pick.open(row);
                }}
              >
                {column.cell(row, index)}
              </button>
            ) : (
              column.cell(row, index)
            )}
          </td>
        );
      })}
    </tr>
  );
});

/** Shows the formatted figure, and the plain one while the cursor is in it. */
function EntryCell({
  name,
  label,
  value,
  shown,
  numeric,
  figure,
  commit,
}: {
  name: string;
  label: string;
  value: string;
  shown: ReactNode;
  numeric: boolean;
  figure: boolean;
  commit: (typed: string) => boolean;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const [wrong, setWrong] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Enter confirms and moves on, which blurs the cell before React has rendered again. The
  // draft lives here so that the same value is not confirmed twice.
  const draft = useRef<string | null>(null);
  const change = (text: string | null) => {
    draft.current = text;
    setTyped(text);
    setWrong(false);
  };

  const confirm = (): boolean => {
    if (draft.current === null) return true;
    const accepted = commit(draft.current);
    if (accepted) change(null);
    else setWrong(true);
    return accepted;
  };
  const latest = useRef(confirm);
  useLayoutEffect(() => {
    latest.current = confirm;
  });
  useLayoutEffect(() => {
    const cell = input.current;
    if (!cell) return;
    const onConfirm = (event: Event) => {
      if (!latest.current()) event.preventDefault();
    };
    cell.addEventListener(CONFIRM, onConfirm);
    return () => {
      cell.removeEventListener(CONFIRM, onConfirm);
    };
  }, []);

  return (
    <span className="relative block h-(--row)">
      <input
        ref={input}
        {...{ [CELL]: name }}
        data-typed={typed !== null}
        aria-label={label}
        aria-invalid={wrong || undefined}
        autoComplete="off"
        inputMode={numeric ? 'decimal' : 'text'}
        dir={numeric ? 'ltr' : undefined}
        value={typed ?? value}
        className={cx(
          'peer h-full w-full bg-transparent px-2 opacity-0 -outline-offset-2! focus:bg-sheet focus:opacity-100',
          figure && 'figure-cell font-figure text-[16px] tabular-nums',
          wrong && 'bg-sheet text-stamp opacity-100! outline-2 outline-stamp!',
        )}
        onFocus={(event) => {
          event.target.select();
        }}
        onChange={(event) => {
          change(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Escape' || typed === null) return;
          event.preventDefault();
          event.stopPropagation();
          change(null);
        }}
        onBlur={confirm}
      />
      {!wrong && (
        <span
          aria-hidden
          className={cx(
            'pointer-events-none absolute inset-0 flex items-center truncate px-2 peer-focus:invisible',
            figure && 'justify-end rtl:justify-start',
          )}
        >
          {shown}
        </span>
      )}
    </span>
  );
}
