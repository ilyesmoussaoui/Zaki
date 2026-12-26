import { formatQuantity, parseDecimalInput } from '@zaki/i18n';
import { ApiError } from '@zaki/contracts';
import { buttonClass, cx, ErrorNotice, Notice, problemOf, type ButtonVariant } from '@zaki/ui';
import { add, isPositive, subtract, typing } from '@zaki/ui/decimal';
import { useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import type { Front } from '../api.js';
import { useNamed } from '../language.js';
import { useT } from '../messages.js';
import type { Place } from '../place.js';

/** A sheet of paper on the desk. */
export const Sheet = ({ children, className }: { children: ReactNode; className?: string }) => (
  <div className={cx('bg-sheet', className)}>{children}</div>
);

export const Name = ({
  of,
  className,
}: {
  of: { name: string; nameAr: string | null };
  className?: string;
}) => <bdi className={cx(className)}>{useNamed()(of.name, of.nameAr)}</bdi>;

/** The wholesaler's own logo, on white because most are drawn for paper. */
export function Logo({ front, place, size }: { front: Front; place: Place; size: 'bar' | 'door' }) {
  const query = new URLSearchParams({
    tenant: place.tenant,
    ...(place.company ? { company: place.company } : {}),
  });
  if (!front.hasLogo) return null;
  return (
    <img
      src={`/portal/v1/logo?${query}`}
      alt=""
      className={cx(
        'rounded-paper bg-sheet object-contain',
        size === 'bar' ? 'size-8 p-0.5' : 'h-20 w-auto max-w-[220px] p-2',
      )}
    />
  );
}

const TOUCH = 'h-(--touch) text-portal-lg';

export const touchButton = (variant: ButtonVariant, className?: string) =>
  buttonClass(variant, cx(TOUCH, className));

export const ButtonLink = ({
  href,
  variant = 'outline',
  className,
  children,
}: {
  href: string;
  variant?: ButtonVariant;
  className?: string;
  children: ReactNode;
}) => (
  <Link href={href} className={touchButton(variant, className)}>
    {children}
  </Link>
);

/** Rings the wholesaler from a phone, and shows the number to a desk. */
export function CallSupplier({ phone, className }: { phone: string | null; className?: string }) {
  const t = useT();
  if (!phone) return null;
  return (
    <a
      href={`tel:${phone.replace(/[^\d+]/g, '')}`}
      className={cx(
        'inline-flex items-center gap-1.5 py-1 font-semibold underline underline-offset-3',
        className,
      )}
    >
      {t('call.supplier')} <span className="figure">{phone}</span>
    </a>
  );
}

const STEP =
  'grid h-full w-11 shrink-0 place-items-center text-[22px] leading-none font-medium select-none enabled:hover:bg-carbon-wash enabled:active:bg-carbon-soft disabled:text-rule';

/** How many of something. Its own figure while someone types, the cart's the rest of the time. */
export function Stepper({
  name,
  value,
  onChange,
  disabled = false,
}: {
  name: string;
  /** Null: none yet. */
  value: string | null;
  onChange: (quantity: string | null) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const [typed, setTyped] = useState<string | null>(null);
  const change = (next: string | null) => {
    setTyped(null);
    onChange(next !== null && isPositive(next) ? next : null);
  };
  return (
    <div
      className={cx(
        'flex h-(--touch) w-[142px] items-stretch rounded-paper border has-[input:focus]:outline-2 has-[input:focus]:outline-carbon',
        value === null ? 'border-ink3' : 'border-carbon bg-carbon-wash',
        disabled && 'border-rule!',
      )}
    >
      <button
        type="button"
        className={STEP}
        aria-label={t('quantity.less', { name })}
        disabled={disabled || value === null}
        onClick={() => {
          change(subtract(value ?? '0', '1'));
        }}
      >
        <span aria-hidden>−</span>
      </button>
      <input
        dir="ltr"
        inputMode="decimal"
        autoComplete="off"
        aria-label={t('quantity.of', { name })}
        disabled={disabled}
        value={typed ?? (value === null ? '' : typing(value))}
        placeholder="0"
        className="w-full min-w-0 bg-transparent text-center font-figure text-portal-price font-semibold tabular-nums outline-none placeholder:font-normal placeholder:text-ink3"
        onFocus={(event) => {
          event.target.select();
        }}
        onChange={(event) => {
          const wire = parseDecimalInput(event.target.value);
          setTyped(event.target.value);
          // An empty field is someone about to type another figure, not a line to remove.
          if (wire !== null && isPositive(wire)) onChange(wire);
        }}
        onBlur={() => {
          if (typed !== null && (typed.trim() === '' || parseDecimalInput(typed) === '0')) {
            change(null);
          }
          setTyped(null);
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur();
        }}
      />
      <button
        type="button"
        className={STEP}
        aria-label={t('quantity.more', { name })}
        disabled={disabled}
        onClick={() => {
          change(add(value ?? '0', '1'));
        }}
      >
        <span aria-hidden>+</span>
      </button>
    </div>
  );
}

/** `3 × Carton de 24`. The figure keeps its place in Arabic. */
export const Packed = ({
  quantity,
  label,
  className,
}: {
  quantity: string;
  label: string;
  className?: string;
}) => (
  <span className={cx(className)}>
    <span className="figure">{formatQuantity(quantity)}</span> × <bdi>{label}</bdi>
  </span>
);

/** A refusal, in the words of a client and not of the office. */
export function Refusal({
  error,
  onRetry,
  className,
}: {
  error: unknown;
  onRetry?: () => void;
  className?: string;
}) {
  const t = useT();
  const key = `refused.${problemOf(error).code}`;
  if (!t.has(key)) {
    return (
      <ErrorNotice
        error={error}
        {...(onRetry ? { onRetry } : {})}
        {...(className ? { className } : {})}
      />
    );
  }
  return (
    <Notice tone="bad" {...(className ? { className } : {})}>
      {t.fromServer(key)}
    </Notice>
  );
}

export const isCode = (error: unknown, code: string): boolean =>
  error instanceof ApiError && error.problem.code === code;

/** Grey lines where the figures will be, so the page does not jump when they come. */
export const Waiting = ({ rows = 6 }: { rows?: number }) => (
  <div aria-hidden className="animate-pulse">
    {Array.from({ length: rows }, (_, index) => (
      <div key={index} className="flex justify-between gap-8 border-b border-rule2 px-4 py-6">
        <span className="h-3 w-1/2 bg-rule2" />
        <span className="h-3 w-20 bg-rule2" />
      </div>
    ))}
  </div>
);
