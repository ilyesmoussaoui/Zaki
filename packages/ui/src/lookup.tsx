import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from 'react';
import { cx } from './cx.js';
import { LoadingLine } from './feedback.js';

/** Lower case and without accents, one character for one, so positions still match the text. */
const plain = (text: string): string =>
  [...text].map((char) => char.normalize('NFD').charAt(0).toLowerCase()).join('');

/** The text with what the person typed marked in it. `cafe` finds `Café`. */
export function Highlight({ text, query }: { text: string; query: string }) {
  const chars = [...text];
  const words = plain(query.trim())
    .split(/\s+/)
    .filter((word) => word !== '');
  const marked = new Set<number>();
  const haystack = plain(text);
  for (const word of words) {
    const at = haystack.indexOf(word);
    if (at >= 0) for (let index = at; index < at + word.length; index++) marked.add(index);
  }
  if (marked.size === 0) return <>{text}</>;
  const parts: { text: string; hit: boolean }[] = [];
  chars.forEach((char, index) => {
    const hit = marked.has(index);
    const last = parts.at(-1);
    if (last?.hit === hit) last.text += char;
    else parts.push({ text: char, hit });
  });
  return (
    <>
      {parts.map((part, index) =>
        part.hit ? (
          <mark key={index} className="bg-bl text-ink">
            {part.text}
          </mark>
        ) : (
          part.text
        ),
      )}
    </>
  );
}

export interface LookupColumn<Item> {
  key: string;
  header: ReactNode;
  cell: (item: Item, query: string) => ReactNode;
  /** A CSS grid width: `1fr`, `110px`. */
  width: string;
  figure?: boolean;
}

/**
 * Search as you type, choose without leaving the keyboard: arrows move, Enter takes, Escape
 * leaves. The first match is already chosen, so typing and Enter is enough.
 */
export function Lookup<Item>({
  label,
  typed,
  onType,
  items,
  itemKey,
  columns,
  onChoose,
  onLeave,
  onNothing,
  loading = false,
  empty,
  placeholder,
  autoFocus = false,
  inputRef,
  inputClass,
  below,
  fit = false,
}: {
  label: string;
  /** Keeps the list as wide as the field, for a dialog or a side panel. */
  fit?: boolean;
  typed: string;
  onType: (typed: string) => void;
  /** `undefined` until there is something to show. */
  items: readonly Item[] | undefined;
  itemKey: (item: Item) => string;
  columns: readonly LookupColumn<Item>[];
  onChoose: (item: Item) => void;
  onLeave?: () => void;
  /** Enter when nothing matches: the text itself becomes the start of something new. */
  onNothing?: (typed: string) => void;
  loading?: boolean;
  empty: ReactNode;
  placeholder?: string;
  autoFocus?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  inputClass?: string;
  /** What to do when nothing fits, such as creating the client. */
  below?: ReactNode;
}) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState({ typed, index: 0 });
  const [focused, setFocused] = useState(false);
  /** What was typed when Enter came before the answer. */
  const [hurried, setHurried] = useState<string | null>(null);
  // New words start again from the best match.
  const index =
    place.typed === typed ? Math.min(place.index, Math.max(0, (items?.length ?? 0) - 1)) : 0;
  const open = focused && typed.trim() !== '' && (items !== undefined || loading);
  const grid = { gridTemplateColumns: columns.map((column) => column.width).join(' ') };

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [index, items]);

  const take = () => {
    const chosen = items?.[index];
    if (chosen !== undefined) onChoose(chosen);
    else if (items?.length === 0) onNothing?.(typed.trim());
  };
  const settle = useRef(take);
  useEffect(() => {
    settle.current = take;
  });
  useEffect(() => {
    if (hurried === null || loading) return;
    setHurried(null);
    if (hurried === typed) settle.current();
  }, [hurried, loading, typed]);

  const move = (step: number) => {
    const count = items?.length ?? 0;
    if (count > 0) setPlace({ typed, index: (index + step + count) % count });
  };

  return (
    <div className="relative w-full">
      <input
        ref={inputRef}
        type="text"
        role="combobox"
        aria-label={label}
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-autocomplete="list"
        aria-activedescendant={open && items?.length ? `${id}-${index}` : undefined}
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        placeholder={placeholder}
        value={typed}
        className={cx(
          'h-9 w-full min-w-0 bg-transparent text-[15px] font-medium outline-none placeholder:font-normal placeholder:text-ink3',
          inputClass,
        )}
        onFocus={() => {
          setFocused(true);
        }}
        onBlur={() => {
          setFocused(false);
        }}
        onChange={(event) => {
          onType(event.target.value);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            if (!open) return;
            event.preventDefault();
            event.stopPropagation();
            move(event.key === 'ArrowDown' ? 1 : -1);
          } else if (event.key === 'Enter') {
            if (typed.trim() === '') return;
            event.preventDefault();
            event.stopPropagation();
            // A stale list must not decide: while the answer to the last letter is on its way,
            // Enter is remembered and takes the first match when it arrives.
            if (loading) setHurried(typed);
            else take();
          } else if (event.key === 'Escape' && (typed !== '' || onLeave)) {
            event.preventDefault();
            event.stopPropagation();
            if (typed === '') onLeave?.();
            else onType('');
          }
        }}
      />
      {open && (
        <div
          ref={list}
          className="absolute start-0 top-full z-20 max-h-[330px] min-w-full overflow-y-auto border-2 border-t-0 border-carbon bg-sheet shadow-list"
          style={{ inlineSize: fit ? '100%' : 'max(100%, min(850px, calc(100vw - 8rem)))' }}
          // The cursor stays in the field when the mouse is used on the list.
          onMouseDown={(event) => {
            event.preventDefault();
          }}
        >
          <LoadingLine active={loading} />
          {items && items.length > 0 && (
            <div
              aria-hidden
              className="sticky top-0 grid h-7 items-center gap-3 bg-well px-3 text-[12px] text-ink2"
              style={grid}
            >
              {columns.map((column) => (
                <span key={column.key} className={cx('truncate', column.figure && 'figure-cell')}>
                  {column.header}
                </span>
              ))}
            </div>
          )}
          <div id={`${id}-list`} role="listbox" aria-label={label}>
            {items?.map((item, position) => {
              const active = position === index;
              return (
                <div
                  key={itemKey(item)}
                  id={`${id}-${position}`}
                  role="option"
                  aria-selected={active}
                  className={cx(
                    'grid min-h-9 cursor-pointer items-center gap-3 px-3 py-1',
                    active ? 'on-pick bg-carbon text-sheet' : 'hover:bg-carbon-wash',
                  )}
                  style={grid}
                  onClick={() => {
                    onChoose(item);
                  }}
                >
                  {columns.map((column) => (
                    <span
                      key={column.key}
                      className={cx('min-w-0 truncate', column.figure && 'figure-cell text-figure')}
                    >
                      {column.cell(item, typed)}
                    </span>
                  ))}
                </div>
              );
            })}
          </div>
          {items?.length === 0 && !loading && <p className="px-3 py-2.5 text-ink2">{empty}</p>}
          {below && <div className="border-t border-rule2 px-3 py-2">{below}</div>}
        </div>
      )}
    </div>
  );
}
