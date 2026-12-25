import type { ReactNode } from 'react';
import { cx } from './cx.js';
import { Link } from './link.js';

/** The name of the screen. One per page. */
export function PageHead({
  title,
  below,
  action,
}: {
  title: ReactNode;
  below?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-4">
      <div className="min-w-0">
        <h1 className="text-title">{title}</h1>
        {below && <div className="mt-1.5 flex flex-wrap items-center gap-1.5">{below}</div>}
      </div>
      {action}
    </div>
  );
}

/** A heading over a full-width ink rule, the way a ledger page opens. */
export function Section({
  title,
  hint,
  action,
  children,
  ruled = true,
  className,
}: {
  title: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  ruled?: boolean;
  className?: string;
}) {
  return (
    <section className={cx('mb-8 last:mb-0', className)}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-name">{title}</h2>
          {hint && <p className="mt-1 max-w-[70ch] text-ink2">{hint}</p>}
        </div>
        {action}
      </div>
      <div className={cx(ruled && 'border-t border-ink')}>{children}</div>
    </section>
  );
}

export interface TabItem {
  href: string;
  label: string;
}

export function LinkTabs({
  label,
  items,
  current,
}: {
  label: string;
  items: readonly TabItem[];
  current: string;
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-x-6">
      {items.map((item) => {
        const active = item.href === current;
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? 'page' : undefined}
            className={cx(
              'py-2.5',
              active
                ? 'font-semibold shadow-[inset_0_-4px_var(--ink)]'
                : 'font-medium text-ink2 hover:text-ink',
            )}
          >
            {item.label}
          </Link>
        );
      })}
    </nav>
  );
}

/** Label and value pairs. Values keep their own direction. */
export function Facts({
  items,
  columns = false,
}: {
  items: readonly { label: ReactNode; value: ReactNode }[];
  /** Side by side in a page header, instead of ruled lines. */
  columns?: boolean;
}) {
  if (columns) {
    return (
      <dl className="flex flex-wrap gap-x-8 gap-y-2">
        {items.map((item, index) => (
          <div key={index}>
            <dt className="text-label text-ink2">{item.label}</dt>
            <dd className="font-semibold">{item.value}</dd>
          </div>
        ))}
      </dl>
    );
  }
  return (
    <dl>
      {items.map((item, index) => (
        <div
          key={index}
          className="flex min-h-10 items-baseline justify-between gap-4 border-b border-rule2 py-2"
        >
          <dt className="text-ink2">{item.label}</dt>
          <dd className="min-w-0 text-end font-medium">{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** How much of a limit is used. Over 80 % it turns amber, at the limit red. */
export function Meter({
  used,
  limit,
  label,
}: {
  used: number;
  limit: number | null;
  label: string;
}) {
  const share =
    limit === null ? 0 : limit === 0 ? (used > 0 ? 100 : 0) : Math.min(100, (used / limit) * 100);
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuenow={used}
      aria-valuemax={limit ?? undefined}
      className="h-[5px] bg-rule2"
    >
      <div
        className={cx(
          'h-full',
          limit !== null && used > limit ? 'bg-stamp' : share >= 80 ? 'bg-warn' : 'bg-ink2',
        )}
        style={{ inlineSize: `${share}%` }}
      />
    </div>
  );
}
