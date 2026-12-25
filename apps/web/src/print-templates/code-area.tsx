import { cx } from '@zaki/ui';
import { useImperativeHandle, useRef, type Ref } from 'react';

export interface CodeAreaHandle {
  /** Puts text where the cursor is, as if it had been typed. */
  insert: (text: string) => void;
  goTo: (line: number) => void;
}
const LINE = 20;
/** The system's own: the design has no fixed-width face, and only code needs one. */
export const CODE_FONT = {
  fontFamily: 'ui-monospace, "Cascadia Mono", Consolas, Menlo, "DejaVu Sans Mono", monospace',
};

/**
 * Code with line numbers. A plain text area, so undo, search and the screen reader work, and
 * Tab still leaves it.
 */
export function CodeArea({
  label,
  value,
  onChange,
  readOnly,
  marked,
  ref,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  readOnly: boolean;
  /** Lines with something to correct. */
  marked: ReadonlySet<number>;
  ref: Ref<CodeAreaHandle>;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  const gutter = useRef<HTMLDivElement>(null);
  const lines = value.split('\n').length;

  useImperativeHandle(ref, () => ({
    insert: (text) => {
      const element = area.current;
      if (!element) return;
      element.focus();
      // Keeps the undo history, which setting the value would erase.
      const typed = document.execCommand?.('insertText', false, text) ?? false;
      if (typed) return;
      const { selectionStart, selectionEnd } = element;
      onChange(value.slice(0, selectionStart) + text + value.slice(selectionEnd));
    },
    goTo: (line) => {
      const element = area.current;
      if (!element) return;
      const start =
        value
          .split('\n')
          .slice(0, line - 1)
          .join('\n').length + (line > 1 ? 1 : 0);
      const end = value.indexOf('\n', start);
      element.focus();
      element.setSelectionRange(start, end === -1 ? value.length : end);
      element.scrollTop = Math.max(0, (line - 5) * LINE);
    },
  }));

  return (
    <div
      dir="ltr"
      style={CODE_FONT}
      className="flex h-[420px] min-h-0 border min-[1100px]:h-auto min-[1100px]:flex-1 border-ink3 text-[13px] leading-[20px] focus-within:outline-2 focus-within:outline-offset-1 focus-within:outline-carbon"
    >
      <div
        ref={gutter}
        aria-hidden
        className="w-11 shrink-0 overflow-hidden border-e border-rule bg-well py-2 text-end text-ink2 select-none"
      >
        {Array.from({ length: lines }, (_, index) => (
          <div
            key={index}
            className={cx('pe-2', marked.has(index + 1) && 'bg-stamp font-semibold text-sheet')}
          >
            {index + 1}
          </div>
        ))}
        {/* Room for the scrollbar of the text, so both reach the same end. */}
        <div className="h-8" />
      </div>
      <textarea
        ref={area}
        aria-label={label}
        value={value}
        readOnly={readOnly}
        wrap="off"
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        className="min-w-0 flex-1 resize-none bg-sheet px-3 py-2 whitespace-pre outline-none"
        onChange={(event) => {
          onChange(event.target.value);
        }}
        onScroll={(event) => {
          if (gutter.current) gutter.current.scrollTop = event.currentTarget.scrollTop;
        }}
      />
    </div>
  );
}
