import type { ReactNode } from 'react';
import { cx } from './cx.js';
import { Link } from './link.js';

/** The page on the desk: a white sheet, and beside it what its figures lead to. */
export function Workspace({
  children,
  aside,
  wide = false,
}: {
  children: ReactNode;
  aside?: ReactNode;
  /** A little more room beside the sheet, for forms and lists of checks. */
  wide?: boolean;
}) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 min-[1100px]:flex-row">
      <section className="flex min-w-0 flex-1 flex-col bg-sheet">{children}</section>
      {aside && (
        <aside
          className={cx(
            'flex shrink-0 flex-col gap-3',
            wide ? 'min-[1100px]:w-[372px]' : 'min-[1100px]:w-[316px]',
          )}
        >
          {aside}
        </aside>
      )}
    </div>
  );
}

/** One subject beside the sheet. */
export function Box({
  title,
  action,
  children,
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="bg-sheet px-4 py-3.5">
      {title && (
        <div className="mb-2 flex items-baseline justify-between gap-3">
          <h2 className="text-[15px]">{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** A label and its amount, amounts aligned under each other. */
export function Line({
  label,
  note,
  children,
  strong = false,
  ruled = false,
}: {
  label: ReactNode;
  note?: ReactNode;
  children: ReactNode;
  strong?: boolean;
  /** Opens a total: an ink rule above. */
  ruled?: boolean;
}) {
  return (
    <div
      className={cx(
        'flex items-baseline justify-between gap-3 py-[3px]',
        ruled && 'mt-1.5 border-t border-ink pt-2',
        strong && 'font-semibold',
      )}
    >
      <span className="min-w-0">
        {label}
        {note != null && <span className="block text-label font-normal text-ink2">{note}</span>}
      </span>
      <span className="figure shrink-0 text-[16px]">{children}</span>
    </div>
  );
}

/** The figure the whole screen leads to. `gap` is the one that should have been zero. */
export function NetPanel({
  label,
  below,
  tone = 'net',
  children,
}: {
  label: ReactNode;
  below?: ReactNode;
  tone?: 'net' | 'gap' | 'even';
  children: ReactNode;
}) {
  const dark = tone === 'net';
  return (
    <section
      aria-live="polite"
      className={cx(
        // Always in sight, above the key bar.
        'sticky bottom-[52px] mt-auto px-4 pt-3 pb-3.5',
        dark ? 'bg-carbon-deep text-sheet' : 'border-t-[3px] bg-sheet',
        tone === 'gap' && 'border-stamp',
        tone === 'even' && 'border-ok',
      )}
    >
      <p className={dark ? 'text-carbon-wash' : 'text-ink2'}>{label}</p>
      <p
        className={cx(
          'figure text-net leading-[1.1] font-semibold rtl:text-right',
          tone === 'gap' && 'text-stamp',
          tone === 'even' && 'text-ok',
        )}
      >
        {children}
      </p>
      {below && (
        <p className={cx('mt-1 text-[13px]', dark ? 'text-carbon-wash' : 'text-ink2')}>{below}</p>
      )}
    </section>
  );
}

export interface Lane<Key extends string> {
  key: Key;
  label: ReactNode;
  count?: ReactNode;
  amount?: ReactNode;
  tone?: 'bad';
}

/** The states a paper goes through, side by side, each with what it weighs. */
export function Lanes<Key extends string>({
  label,
  lanes,
  value,
  onChange,
}: {
  label: string;
  lanes: readonly Lane<Key>[];
  value: Key;
  onChange: (key: Key) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap border-y border-ink">
      {lanes.map((lane) => {
        const active = lane.key === value;
        return (
          <button
            key={lane.key}
            type="button"
            aria-pressed={active}
            onClick={() => {
              onChange(lane.key);
            }}
            className={cx(
              'min-w-[150px] flex-1 border-s border-rule px-5 py-2.5 text-start -outline-offset-4! first:border-s-0',
              active ? 'bg-ink text-sheet focus-visible:outline-bl!' : 'hover:bg-well',
            )}
          >
            <span className="flex justify-between gap-3 text-[13px] font-medium">
              {lane.label}
              {lane.count != null && <span className="figure">{lane.count}</span>}
            </span>
            {lane.amount != null && (
              <span
                className={cx(
                  'figure block text-[21px] leading-tight font-semibold rtl:text-right',
                  lane.tone === 'bad' && !active && 'text-stamp',
                )}
              >
                {lane.amount}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export type CheckTone = 'bad' | 'warn' | 'ok';
const DOT: Record<CheckTone, string> = { bad: 'bg-stamp', warn: 'bg-warn', ok: 'bg-ok' };

export interface Check {
  key: string;
  tone: CheckTone;
  /** The severity in words, for those who cannot tell the dots apart. */
  toneLabel: string;
  text: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
}

/** What stands between a person and a declaration, the blocking ones first. */
export function CheckList({ checks }: { checks: readonly Check[] }) {
  return (
    <ul>
      {checks.map((check) => (
        <li
          key={check.key}
          className="grid grid-cols-[12px_1fr_auto] items-baseline gap-2.5 border-b border-rule2 py-2.5 last:border-0"
        >
          <span className={cx('size-2.5 rounded-full', DOT[check.tone])}>
            <span className="sr-only">{check.toneLabel}</span>
          </span>
          <span className="min-w-0">
            {check.text}
            {check.hint != null && <span className="block text-label text-ink2">{check.hint}</span>}
          </span>
          {check.action}
        </li>
      ))}
    </ul>
  );
}

/** The link at the end of a check or a ledger line. */
export function GoLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="font-medium text-carbon underline underline-offset-3">
      {children}
    </Link>
  );
}
