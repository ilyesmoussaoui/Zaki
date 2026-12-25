import { cx, Figure } from '@zaki/ui';
import { formatAmount } from '@zaki/i18n';
import { useEffect, useId, useRef, type ComponentProps, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'wouter';
import { useT } from '../messages.js';

/** The parts of the approved phone screens. Nothing here is smaller than a thumb. */

export function Screen({
  title,
  below,
  back,
  end,
  banner,
  footer,
  children,
}: {
  title: ReactNode;
  below?: ReactNode;
  /** Where the arrow leads. */
  back?: string;
  end?: ReactNode;
  banner?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const t = useT();
  return (
    <div className="van-screen">
      <header className="on-dark flex items-start gap-3 bg-carbon-deep px-4 pt-[max(18px,env(safe-area-inset-top))] pb-3.5 text-sheet">
        {back !== undefined && (
          <Link
            href={back}
            aria-label={t('action.back')}
            className="-ms-3 -my-1.5 grid size-(--touch) shrink-0 place-items-center"
          >
            <Arrow />
          </Link>
        )}
        <div className="min-w-0 flex-1">
          <h1 className="text-van-title break-words">{title}</h1>
          {below && <p className="mt-0.5 text-body text-sheet/85">{below}</p>}
        </div>
        {end}
      </header>
      {banner}
      <main className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
        {children}
      </main>
      {footer && (
        <footer className="flex gap-2.5 border-t border-rule px-4 pt-3 pb-[max(18px,env(safe-area-inset-bottom))]">
          {footer}
        </footer>
      )}
    </div>
  );
}

const Arrow = () => (
  <svg viewBox="0 0 24 24" className="size-6 rtl:-scale-x-100" fill="none" aria-hidden>
    <path d="M14.5 5 7.5 12l7 7" stroke="currentColor" strokeWidth="2.4" />
  </svg>
);

type BigProps = ComponentProps<'button'> & {
  tone?: 'primary' | 'outline' | 'danger';
  narrow?: boolean;
  busy?: boolean;
};
export function Big({
  tone = 'primary',
  narrow = false,
  busy = false,
  disabled,
  className,
  children,
  ...rest
}: BigProps) {
  return (
    <button
      type="button"
      {...rest}
      disabled={disabled === true || busy}
      aria-busy={busy || undefined}
      className={cx(
        'relative min-h-[54px] rounded-paper px-3 font-semibold',
        narrow ? 'shrink-0 basis-[118px] text-van' : 'flex-1 text-van-lg',
        tone === 'primary' &&
          'bg-carbon text-sheet active:bg-carbon-deep disabled:bg-rule disabled:text-ink2',
        tone === 'outline' &&
          'border-[1.5px] border-ink bg-sheet active:bg-well disabled:border-rule disabled:text-ink3',
        tone === 'danger' &&
          'border-[1.5px] border-stamp bg-sheet text-stamp active:bg-stamp-wash disabled:border-rule disabled:text-ink3',
        className,
      )}
    >
      {children}
      {busy && <span className="loading-line absolute inset-x-0 bottom-0" aria-hidden />}
    </button>
  );
}

/** A row that leads somewhere. */
export function Row({
  title,
  below,
  end,
  href,
  onClick,
  tone,
}: {
  title: ReactNode;
  below?: ReactNode;
  end?: ReactNode;
  href?: string;
  onClick?: () => void;
  tone?: 'bad';
}) {
  const body = (
    <>
      <span className="min-w-0 flex-1 text-start">
        <span className={cx('block font-semibold', tone === 'bad' && 'text-stamp')}>{title}</span>
        {below && <span className="block text-[13px] text-ink2">{below}</span>}
      </span>
      {end && <span className="shrink-0 text-end">{end}</span>}
    </>
  );
  const shape = 'flex min-h-[58px] w-full items-center gap-3 border-b border-rule2 px-4 py-2.5';
  if (href !== undefined) {
    return (
      <Link href={href} className={cx(shape, 'active:bg-well')}>
        {body}
      </Link>
    );
  }
  return onClick ? (
    <button type="button" onClick={onClick} className={cx(shape, 'active:bg-well')}>
      {body}
    </button>
  ) : (
    <div className={shape}>{body}</div>
  );
}

export const Heading = ({ children, end }: { children: ReactNode; end?: ReactNode }) => (
  <div className="flex items-baseline justify-between gap-3 px-4 pt-4 pb-1.5">
    <h2 className="text-van-lg">{children}</h2>
    {end && <span className="text-[13px] text-ink2">{end}</span>}
  </div>
);

/** The total block that stays above the buttons. */
export const Totals = ({ children }: { children: ReactNode }) => (
  // One column of figures, so the units stand under each other in both writing directions.
  <div className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-[3px] bg-well px-4 py-3 *:col-span-2">
    {children}
  </div>
);
export const Total = ({ label, value }: { label: ReactNode; value: string }) => (
  <div className="grid grid-cols-subgrid text-van">
    <span>{label}</span>
    <Figure className="text-right">{formatAmount(value)}</Figure>
  </div>
);
export const GrandTotal = ({
  label,
  value,
  bad = false,
}: {
  label: ReactNode;
  value: string;
  bad?: boolean;
}) => (
  <div className="mt-1.5 grid grid-cols-subgrid items-baseline border-t border-ink pt-1.5 text-van-lg font-semibold">
    <span>{label}</span>
    <Figure className={cx('text-right text-van-total leading-[1.15]', bad && 'text-stamp')}>
      {signed(value)}
    </Figure>
  </div>
);
/** A true minus sign, which is as wide as the digits. */
export const signed = (value: string): string => formatAmount(value).replace('-', '−');

/** − 8 +, and the number itself can be typed. */
export function Stepper({
  value,
  onChange,
  label,
  max,
  tone,
}: {
  value: number;
  onChange: (value: number) => void;
  label: string;
  max?: number;
  tone?: 'bad';
}) {
  const t = useT();
  const set = (next: number) => {
    onChange(Math.max(0, max === undefined ? next : Math.min(max, next)));
  };
  return (
    <span
      className={cx(
        'inline-flex h-(--touch) shrink-0 rounded-paper border-[1.5px] bg-sheet',
        tone === 'bad' ? 'border-stamp' : 'border-ink',
      )}
      role="group"
      aria-label={label}
    >
      <button
        type="button"
        aria-label={t('step.less')}
        disabled={value <= 0}
        className="w-(--touch) text-[22px] leading-none active:bg-well disabled:text-ink3"
        onClick={() => {
          set(value - 1);
        }}
      >
        −
      </button>
      <input
        aria-label={label}
        inputMode="numeric"
        dir="ltr"
        value={value === 0 ? '' : value.toString()}
        placeholder="0"
        className="w-[52px] border-x border-rule bg-transparent text-center font-figure text-van-count font-semibold tabular-nums"
        onFocus={(event) => {
          event.target.select();
        }}
        onChange={(event) => {
          const digits = event.target.value.replace(/\D/g, '').slice(0, 5);
          set(digits === '' ? 0 : Number(digits));
        }}
      />
      <button
        type="button"
        aria-label={t('step.more')}
        disabled={max !== undefined && value >= max}
        className="w-(--touch) text-[22px] leading-none active:bg-well disabled:text-ink3"
        onClick={() => {
          set(value + 1);
        }}
      >
        +
      </button>
    </span>
  );
}

/** Opens from the bottom. Mounted means open, as with the office's dialogs. */
export function Sheet({
  title,
  onClose,
  footer,
  children,
}: {
  title: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const t = useT();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      aria-labelledby={id}
      className="van-sheet"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        // The backdrop belongs to the dialog element itself.
        if (event.target === ref.current) onClose();
      }}
    >
      <div className="grid grid-cols-1">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-ink bg-sheet py-1.5 ps-4 pe-1.5">
          <h2 id={id} className="text-name">
            {title}
          </h2>
          <button
            type="button"
            aria-label={t('action.close')}
            className="grid size-(--touch) place-items-center"
            onClick={onClose}
          >
            <svg viewBox="0 0 24 24" className="size-6" fill="none" aria-hidden>
              <path d="m6 6 12 12M18 6 6 18" stroke="currentColor" strokeWidth="2.2" />
            </svg>
          </button>
        </div>
        {children}
        {footer && (
          <div className="sticky bottom-0 flex gap-2.5 border-t border-rule bg-sheet px-4 pt-3 pb-[max(18px,env(safe-area-inset-bottom))]">
            {footer}
          </div>
        )}
      </div>
    </dialog>,
    document.body,
  );
}

/** Choices side by side, large enough to hit in a moving cab. */
export function Choice<Value extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: Value | null;
  options: readonly { readonly value: Value; readonly label: string }[];
  onChange: (value: Value) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          className={cx(
            'min-h-(--touch) flex-1 rounded-paper border-[1.5px] px-3 font-semibold whitespace-nowrap',
            option.value === value
              ? 'border-carbon bg-carbon-wash text-carbon'
              : 'border-ink3 bg-sheet active:bg-well',
          )}
          onClick={() => {
            onChange(option.value);
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/** The big number a hand types: money handed over, money counted. */
export function MoneyInput({
  label,
  value,
  onChange,
  hint,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (typed: string) => void;
  hint?: ReactNode;
  autoFocus?: boolean;
}) {
  const id = useId();
  const t = useT();
  return (
    <div>
      <label htmlFor={id} className="mb-1 block font-semibold">
        {label}
      </label>
      <div
        className="flex items-baseline gap-2 border-b-2 border-ink pb-1 focus-within:border-carbon"
        dir="ltr"
      >
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          autoFocus={autoFocus}
          value={value}
          placeholder="0,00"
          className="w-0 flex-1 bg-transparent text-right font-figure text-title font-semibold tabular-nums outline-none placeholder:text-ink3"
          onFocus={(event) => {
            event.target.select();
          }}
          onChange={(event) => {
            onChange(event.target.value);
          }}
        />
        <span className="text-ink2">{t('dza')}</span>
      </div>
      {hint && <p className="mt-1 text-[13px] text-ink2">{hint}</p>}
    </div>
  );
}
