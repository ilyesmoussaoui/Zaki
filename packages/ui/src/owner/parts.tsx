import { parseAlert, type api } from '@zaki/contracts';
import { alertText, formatAmount, formatDate, formatLongDate, ownerMessages } from '@zaki/i18n';
import { useState, type ReactNode } from 'react';
import { cx } from '../cx.js';
import { add, isNegative, isPositive, isZero } from '../decimal.js';
import { createUseT, useLocale } from '../locale.js';
import { Chip, Figure, type Tone } from '../text.js';
import { dinars, heights, scaleOf, short, verdict, type Day } from './figures.js';

/** The parts of the owner's board, shared by the office and the phone. */
export const useOwnerT = createUseT(ownerMessages);
type OwnerBoard = api.OwnerBoard;
type Closing = OwnerBoard['closings'][number];

/** Whole dinars. The exact amount shows when pointed at. */
export const Dinars = ({ value, className }: { value: string; className?: string }) => (
  <span className={cx('figure', className)} title={formatAmount(value)}>
    {dinars(value)}
  </span>
);

/** A label and its figure on a hairline. `sub` belongs to the line above it. */
export function FigureLine({
  label,
  note,
  sub = false,
  total = false,
  children,
}: {
  label: ReactNode;
  note?: ReactNode;
  sub?: boolean;
  /** The lines below add up to this one. */
  total?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cx(
        'flex items-baseline justify-between gap-3 border-b py-[7px]',
        total ? 'border-ink' : 'border-rule2',
        sub && 'ps-3.5 text-ink2',
      )}
    >
      <span className="min-w-0">
        {label}
        {note != null && <span className="block text-label text-ink2">{note}</span>}
      </span>
      <span
        className={cx(
          'shrink-0 rtl:min-w-[4.9rem] rtl:text-right',
          sub ? 'text-[17px] font-medium' : 'text-[18px] font-semibold',
        )}
      >
        {children}
      </span>
    </div>
  );
}

/** The figure the owner opens the page for, and how it compares. */
export function TodaySales({
  days,
  ttc,
  className,
}: {
  days: readonly Day[];
  ttc: string;
  /** The size of the figure. */
  className: string;
}) {
  const t = useOwnerT();
  const { locale } = useLocale();
  const result = verdict(days);
  const weekday = (date: string) =>
    new Intl.DateTimeFormat(locale === 'ar' ? 'ar-DZ' : 'fr-FR', {
      weekday: 'long',
      timeZone: 'UTC',
    }).format(new Date(`${date}T00:00:00Z`));
  return (
    <>
      <p className="rtl:text-right">
        <Dinars
          value={ttc}
          className={cx(
            'font-semibold tracking-[-0.02em]',
            isNegative(ttc) && 'text-stamp',
            className,
          )}
        />
      </p>
      <p className="text-ink2">
        {t('sales.unit')} {result?.kind === 'best' && t('sales.best')}
        {(result?.kind === 'more' || result?.kind === 'less') &&
          t(`sales.${result.kind}`, { rate: result.rate, day: weekday(result.date) })}
      </p>
    </>
  );
}

const MOTION = 'origin-bottom motion-safe:animate-[rise_420ms_cubic-bezier(.2,.7,.2,1)_backwards]';

/** One bar a day, today last. Pointing at a day reads it out in full above the bars. */
export function DayBars({
  days,
  className,
}: {
  days: readonly Day[];
  /** The height of the plot. */
  className: string;
}) {
  const t = useOwnerT();
  const { locale } = useLocale();
  const [read, setRead] = useState<number | null>(null);
  const scale = scaleOf(days);
  const size = heights(days);
  const letter = new Intl.DateTimeFormat(locale === 'ar' ? 'ar-DZ' : 'fr-FR', {
    weekday: 'narrow',
    timeZone: 'UTC',
  });
  const shown = read === null ? undefined : days[read];
  const last = days.length - 1;
  return (
    <figure
      onPointerLeave={() => {
        setRead(null);
      }}
    >
      <figcaption className="flex min-h-[21px] items-baseline justify-between gap-4">
        <span className="text-[15px] font-semibold">{t(`days.${scale}`)}</span>
        {shown && (
          <span className="shrink-0 text-ink2" aria-hidden>
            {formatLongDate(shown.date, locale).replace(/\s\d{4}$/, '')}{' '}
            <Figure className="ms-1 text-[16px] font-semibold text-ink">
              {formatAmount(shown.ttc).replace('-', '−')}
            </Figure>
          </span>
        )}
      </figcaption>
      <div aria-hidden className={cx('mt-6 flex border-b border-ink', className)}>
        {days.map((day, index) => (
          <div
            key={day.date}
            className="flex h-full min-w-0 flex-1 items-end px-[3px] sm:px-[5px]"
            onPointerEnter={() => {
              setRead(index);
            }}
          >
            <div
              className={cx(
                'relative w-full rounded-t-[3px]',
                MOTION,
                index === last ? 'bg-carbon' : read === index ? 'bg-carbon-mid' : 'bg-carbon-soft',
              )}
              style={{ blockSize: `${size[index] ?? 0}%`, animationDelay: `${index * 18}ms` }}
            >
              {!isZero(day.ttc) && (
                <span
                  className={cx(
                    'figure absolute inset-x-[-6px] bottom-full mb-1 text-center text-[14px] leading-none font-semibold',
                    isNegative(day.ttc) && 'text-stamp',
                  )}
                >
                  {short(day.ttc, scale, index === last && scale === 'millions' ? 2 : 1)}
                </span>
              )}
            </div>
          </div>
        ))}
      </div>
      <div aria-hidden className="flex pt-1.5 text-[13px] text-ink2">
        {days.map((day, index) => (
          <span
            key={day.date}
            className={cx('min-w-0 flex-1 text-center', index === last && 'font-semibold text-ink')}
          >
            {letter.format(new Date(`${day.date}T00:00:00Z`))}{' '}
            <Figure>{day.date.slice(8).replace(/^0/, '')}</Figure>
          </span>
        ))}
      </div>
      <ul className="sr-only">
        {days.map((day) => (
          <li key={day.date}>
            {formatLongDate(day.date, locale)} : {formatAmount(day.ttc)}
          </li>
        ))}
      </ul>
    </figure>
  );
}

const BANDS = [
  { key: 'due.notDue', fill: 'bg-carbon-soft', of: (r) => r.notDue },
  { key: 'due.d30', fill: 'bg-carbon-mid', of: (r) => r.d0to30 },
  { key: 'due.d60', fill: 'bg-carbon', of: (r) => add(r.d31to60, r.d61to90) },
  { key: 'due.d90', fill: 'bg-stamp', of: (r) => r.over90 },
] as const satisfies readonly {
  key: string;
  fill: string;
  of: (receivables: OwnerBoard['receivables']) => string;
}[];

/** What clients owe, by how late it is. The older, the darker; past ninety days, red. */
export function AgingBar({
  receivables,
  legend = true,
}: {
  receivables: OwnerBoard['receivables'];
  legend?: boolean;
}) {
  const t = useOwnerT();
  const bands = BANDS.map((band) => ({ ...band, amount: band.of(receivables) }));
  return (
    <>
      <div className="flex h-[30px] gap-0.5" aria-hidden>
        {bands
          .filter(({ amount }) => isPositive(amount))
          .map(({ key, fill, amount }) => (
            <span
              key={key}
              className={cx('min-w-[3px]', fill)}
              style={{ flexGrow: amount.replace(/\..*/, ''), flexBasis: 0 }}
              title={`${t(key)} : ${formatAmount(amount)}`}
            />
          ))}
      </div>
      <dl className={cx('mt-2.5 grid grid-cols-2 gap-3 sm:grid-cols-4', !legend && 'sr-only')}>
        {bands.map(({ key, fill, amount }) => (
          <div key={key}>
            <dt className="text-[13px] text-ink2">
              <span aria-hidden className={cx('me-[7px] inline-block size-3 align-[-1px]', fill)} />
              {t(key)}
            </dt>
            <dd
              className={cx(
                'text-[18px] font-semibold rtl:text-right',
                key === 'due.d90' && isPositive(amount) && 'text-stamp',
              )}
            >
              <Dinars value={amount} />
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}

const TONES: Record<api.OwnerAlert['severity'], Tone> = {
  CRITICAL: 'bad',
  WARNING: 'warn',
  INFO: 'mute',
};

/** One alert: what happened on a coloured label, then the facts. */
export function AlertItem({
  alert,
  time,
  action,
}: {
  alert: api.OwnerAlert;
  time?: ReactNode;
  action?: ReactNode;
}) {
  const t = useOwnerT();
  const { locale } = useLocale();
  const facts = parseAlert(alert);
  // Sent by a newer server than this page. The next reload knows it.
  if (!facts) return null;
  const { title, lines } = alertText(facts, locale);
  return (
    <li className="border-b border-rule py-3 last:border-0">
      <div className="flex items-start justify-between gap-3">
        <span
          className={cx(
            'rounded-paper px-2 py-0.5 text-[14px] font-semibold',
            CHIP[TONES[alert.severity]],
          )}
        >
          <span className="sr-only">{t(`severity.${alert.severity}`)} : </span>
          {title}
        </span>
        {time && <span className="shrink-0 pt-0.5 text-[13px] text-ink2">{time}</span>}
      </div>
      {lines.length > 0 && (
        <div className="mt-1.5 grid gap-px">
          {lines.map((line, index) => (
            <p key={index} className="break-words">
              {line}
            </p>
          ))}
        </div>
      )}
      {action && <div className="mt-1">{action}</div>}
    </li>
  );
}
const CHIP: Record<Tone, string> = {
  ok: 'bg-ok-wash text-ok',
  warn: 'bg-warn-wash text-warn',
  bad: 'bg-stamp-wash text-stamp',
  mute: 'bg-rule2 text-ink2',
  sel: 'bg-carbon-wash text-carbon',
};

/** Where a cashbox stands this evening. */
export function ClosingChip({ closing }: { closing: Closing }) {
  const t = useOwnerT();
  if (closing.state === 'LATE') {
    return (
      <Chip tone="bad">
        {t('closings.LATE', { date: closing.since ? formatDate(closing.since) : '' })}
      </Chip>
    );
  }
  if (closing.state === 'OPEN') return <Chip tone="warn">{t('closings.OPEN')}</Chip>;
  const { difference } = closing;
  return difference === null || isZero(difference) ? (
    <Chip tone="ok">{t('closings.CLOSED')}</Chip>
  ) : (
    <Chip tone="bad">
      {t('closings.gap', { amount: `${isPositive(difference) ? '+' : ''}${dinars(difference)}` })}
    </Chip>
  );
}

const LOT_BANDS = ['expired', 'd30', 'd60', 'd90'] as const;
/** What will be lost if it is not sold, the nearest dates first. */
export function LotLines({ lots }: { lots: NonNullable<OwnerBoard['lots']> }) {
  const t = useOwnerT();
  return LOT_BANDS.filter((band) => band !== 'expired' || lots.expired.count > 0).map((band) => {
    const { count, value } = lots[band];
    const text = t('lots.count', { count });
    return (
      <FigureLine
        key={band}
        label={<span className={cx(band === 'expired' && 'text-stamp')}>{t(`lots.${band}`)}</span>}
        note={value !== undefined && count > 0 ? text : undefined}
      >
        {value === undefined ? (
          <span className="text-body font-medium">{text}</span>
        ) : (
          <Dinars value={value} className={cx(band === 'expired' && 'text-stamp')} />
        )}
      </FigureLine>
    );
  });
}

/** How long a product still lasts, in words. */
export function DaysLeft({ item }: { item: OwnerBoard['lowStock']['items'][number] }) {
  const t = useOwnerT();
  if (!isPositive(item.onHand))
    return <span className="font-semibold text-stamp">{t('stock.out')}</span>;
  if (item.daysLeft === null) return <span className="text-ink2">{t('stock.noSales')}</span>;
  return (
    <span className={cx(item.daysLeft <= 3 && 'font-semibold text-stamp')}>
      {t('stock.days', { count: item.daysLeft })}
    </span>
  );
}
