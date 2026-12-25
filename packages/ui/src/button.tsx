import type { ComponentProps, ReactNode } from 'react';
import { cx } from './cx.js';
import { Kbd } from './text.js';

/** `primary` is the filled one. A screen has one at most. */
export type ButtonVariant = 'primary' | 'outline' | 'danger' | 'quiet';

const VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-carbon text-sheet hover:bg-carbon-deep disabled:bg-rule disabled:text-ink2',
  outline:
    'border-[1.5px] border-ink bg-sheet hover:bg-well disabled:border-rule disabled:text-ink3',
  danger:
    'border-[1.5px] border-stamp bg-sheet text-stamp hover:bg-stamp-wash disabled:border-rule disabled:text-ink3',
  quiet: 'text-ink underline underline-offset-3 hover:text-carbon disabled:text-ink3',
};

export const buttonClass = (variant: ButtonVariant = 'outline', className?: string): string =>
  cx(
    'inline-flex h-(--control) items-center justify-center gap-2 rounded-paper text-[15px] font-semibold whitespace-nowrap',
    variant === 'quiet' ? 'px-1 font-medium' : 'px-4',
    VARIANTS[variant],
    className,
  );

export interface ButtonProps extends Omit<ComponentProps<'button'>, 'children'> {
  variant?: ButtonVariant;
  /** Shows the key that does the same thing. */
  combo?: string;
  /** While true the button keeps its width, refuses clicks and says it is working. */
  busy?: boolean;
  children: ReactNode;
}

export function Button({
  variant = 'outline',
  combo,
  busy = false,
  disabled,
  className,
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled === true || busy}
      aria-busy={busy || undefined}
      className={buttonClass(variant, cx(busy && 'cursor-progress!', 'relative', className))}
      {...rest}
      data-autofocus={rest.autoFocus || undefined}
    >
      {combo && <Kbd combo={combo} />}
      {children}
      {busy && <span className="loading-line absolute inset-x-0 bottom-0" aria-hidden />}
    </button>
  );
}
