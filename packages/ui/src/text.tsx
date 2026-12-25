import {
  formatAmount,
  formatCount,
  formatDate,
  formatInstant,
  formatQuantity,
  formatRate,
} from '@zaki/i18n';
import type { ReactNode } from 'react';
import { cx } from './cx.js';
import { useCommonT, useLocale } from './locale.js';

/** Any reference, code or number. Stays left-to-right inside Arabic text. */
export function Figure({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx('figure', className)}>{children}</span>;
}

interface WireValue {
  /** A decimal string as the API sends it. Never a number. */
  value: string;
  className?: string;
}

export function Amount({ value, unit = false, className }: WireValue & { unit?: boolean }) {
  const t = useCommonT();
  if (!unit) return <Figure className={cx(className)}>{formatAmount(value)}</Figure>;
  return (
    <span className={cx('whitespace-nowrap', className)}>
      <Figure>{formatAmount(value)}</Figure> {t('dza')}
    </span>
  );
}

export const Quantity = ({ value, className }: WireValue) => (
  <Figure className={cx(className)}>{formatQuantity(value)}</Figure>
);
export const Rate = ({ value, className }: WireValue) => (
  <Figure className={cx(className)}>{formatRate(value)}</Figure>
);
export const Count = ({ value, className }: { value: number; className?: string }) => (
  <Figure className={cx(className)}>{formatCount(value)}</Figure>
);
export const DateText = ({ value, className }: WireValue) => (
  <time dateTime={value} className={cx('figure', className)}>
    {formatDate(value)}
  </time>
);
export const InstantText = ({ value, className }: WireValue) => (
  <time dateTime={value} className={cx('figure', className)}>
    {formatInstant(value)}
  </time>
);

const KEY_NAMES: Record<string, { fr: string; en: string }> = {
  Delete: { fr: 'Suppr', en: 'Del' },
  Escape: { fr: 'Échap', en: 'Esc' },
  Enter: { fr: 'Entrée', en: 'Enter' },
  Shift: { fr: 'Maj', en: 'Shift' },
  ArrowUp: { fr: '↑', en: '↑' },
  ArrowDown: { fr: '↓', en: '↓' },
  ArrowLeft: { fr: '←', en: '←' },
  ArrowRight: { fr: '→', en: '→' },
};

/**
 * A key as printed on the keyboard. PCs sold in Algeria have French legends, so Arabic uses
 * the French names.
 */
export function Kbd({ combo, className }: { combo: string; className?: string }) {
  const { locale } = useLocale();
  const names = combo
    .split('+')
    .map((part) => KEY_NAMES[part]?.[locale === 'en' ? 'en' : 'fr'] ?? part);
  return (
    <kbd
      dir="ltr"
      className={cx(
        'figure inline-flex h-5 min-w-6 items-center justify-center rounded-paper border border-b-2 border-ink bg-sheet px-[5px] text-[12px] leading-none font-semibold text-ink',
        className,
      )}
    >
      {names.join(' ')}
    </kbd>
  );
}

export type Tone = 'ok' | 'warn' | 'bad' | 'mute' | 'sel';

const CHIP_TONES: Record<Tone, string> = {
  ok: 'bg-ok-wash text-ok',
  warn: 'bg-warn-wash text-warn',
  bad: 'bg-stamp-wash text-stamp',
  mute: 'bg-rule2 text-ink2',
  sel: 'bg-carbon-wash text-carbon',
};

/** A status, always in words. The colour only repeats what the text says. */
export function Chip({ tone = 'mute', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span
      className={cx(
        'inline-flex h-[22px] items-center gap-1 rounded-paper px-2 text-label font-medium whitespace-nowrap',
        CHIP_TONES[tone],
      )}
    >
      {children}
    </span>
  );
}

export type Paper = 'devis' | 'bc' | 'bl' | 'facture' | 'avoir' | 'transfert';

/** The colour each document has on screen, like the copies of a carbon form. */
export const PAPER_CLASS: Record<Paper, string> = {
  devis: 'bg-devis',
  bc: 'bg-bc',
  bl: 'bg-bl',
  facture: 'bg-sheet outline-2 -outline-offset-2 outline-ink',
  avoir: 'bg-avoir',
  transfert: 'bg-transfert',
};
