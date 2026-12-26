import { DENOMINATIONS } from '@zaki/contracts';
import { D, sum, toAmount, ZERO } from '@zaki/fiscal-engine';
import { formatAmount, formatDate, formatQuantity } from '@zaki/i18n';
import { cx, Figure, Notice, TextAreaField, TextField, useToast } from '@zaki/ui';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { useLink, useVan } from '../day.js';
import {
  cashSummary,
  closeCashDay,
  closeTour,
  countedCash,
  stockDifference,
  type Counts,
} from '../engine/index.js';
import { useT } from '../messages.js';
import { LinkBanner } from '../ui/banner.js';
import { inPackages, useAct, useName, usePrint } from '../ui/helpers.js';
import { Big, GrandTotal, Heading, Row, Screen, Sheet, signed, Total, Totals } from '../ui/kit.js';
import { MenuButton } from './menu.js';

const NOTES = DENOMINATIONS;
const digits = (text: string, length: number) => text.replace(/\D/g, '').slice(0, length);

/** End of the tour: everything is counted before the figures are shown as settled. */
export function ClosingScreen() {
  const { van, day } = useVan();
  const t = useT();
  const name = useName();
  const [, go] = useLocation();
  const { run, busy } = useAct();
  const { print } = usePrint();
  const [counted, setCounted] = useState<Record<string, string>>({});
  const [counts, setCounts] = useState<Counts>({});
  const [odometer, setOdometer] = useState('');
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const { tour } = day.sections;
  const { state } = day;
  if (!tour || !state) return null;

  const rows = day.stock.map((row) => {
    const typed = counted[row.key];
    const found = typed === undefined || typed === '' ? null : D(typed);
    return {
      row,
      found,
      product: day.products.get(row.productId),
      gap: found && stockDifference(row, found),
    };
  });
  const toCount = rows.filter((r) => r.found === null).length;
  const cash = countedCash(counts);
  const figures = cashSummary({ opening: state.cash.opening, rows: day.cash, counted: cash });
  const off = rows.filter((r) => r.gap && !r.gap.isZero());
  const hasGap = off.length > 0 || figures.isGap;
  const say = (wanted: 'missing' | 'extra') => {
    const is = (gap: { isNeg(): boolean; isZero(): boolean }) =>
      !gap.isZero() && gap.isNeg() === (wanted === 'missing');
    const items = off.flatMap(({ product, gap }) =>
      product && gap && is(gap)
        ? [
            t('close.itemOf', {
              quantity: inPackages(product, gap.abs(), name),
              name: name(product.nameFr, product.nameAr),
            }),
          ]
        : [],
    );
    if (figures.isGap && is(figures.difference)) {
      items.push(`${formatAmount(figures.difference.abs().toFixed(2))} ${t('dza')}`);
    }
    return items.length > 0 ? t(`close.${wanted}`, { items: items.join(', ') }) : null;
  };
  const visited = day.visits.filter((v) => v.outcome !== 'PENDING').length;
  const finish = () =>
    run(
      () =>
        closeTour(van.engine, {
          stock: rows.map((r) => ({ key: r.row.key, counted: toAmount(r.found ?? ZERO) })),
          counts,
          checks: { count: figures.checkCount, amount: toAmount(figures.checks) },
          odometer: odometer === '' ? null : Number(odometer),
          reason,
        }),
      (result) => {
        void print([result.countId, result.closingId]);
        go('/', { replace: true });
      },
    );

  return (
    <Screen
      title={t('close.title')}
      below={t('close.below', {
        route: tour.route?.name ?? tour.number,
        count: visited,
        all: day.visits.length,
      })}
      back="/"
      banner={<LinkBanner />}
      footer={
        <Big
          busy={busy}
          disabled={toCount > 0}
          onClick={() => {
            setAsking(true);
          }}
        >
          {toCount > 0
            ? t('close.toCount', { count: toCount })
            : t(hasGap ? 'close.goReason' : 'close.go')}
        </Big>
      }
    >
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <Heading end={t('close.stockHint')}>{t('close.stock')}</Heading>
        <table className="w-full table-fixed border-separate border-spacing-0">
          <thead>
            <tr className="text-[13px] text-ink2 [&>th]:border-b [&>th]:border-ink [&>th]:py-1.5 [&>th]:font-medium">
              <th scope="col" className="w-[36%] ps-4 text-start">
                {t('close.item')}
              </th>
              <th scope="col" className="figure-cell w-[15%] px-1">
                {t('stock.loaded')}
              </th>
              <th scope="col" className="figure-cell w-[14%] px-1">
                {t('stock.sold')}
              </th>
              <th scope="col" className="figure-cell w-[20%] px-1">
                {t('close.counted')}
              </th>
              <th scope="col" className="figure-cell w-[15%] pe-4 ps-1">
                {t('close.gap')}
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ row, gap, product }) => {
              const bad = gap !== null && !gap.isZero();
              const label = product ? name(product.nameFr, product.nameAr) : row.productId;
              return (
                <tr
                  key={row.key}
                  className={cx(
                    '[&>td]:border-b [&>td]:border-rule2 [&>td]:py-1',
                    bad && 'bg-stamp-wash',
                  )}
                >
                  <td className="ps-4 pe-1 text-[14.5px] leading-tight text-balance">
                    {label}
                    {row.lotNumber && (
                      <small className="block text-[12px] text-ink2">
                        <Figure>{row.lotNumber}</Figure>
                      </small>
                    )}
                  </td>
                  <td className="figure-cell px-1">
                    <Figure className="text-[16px]">
                      {formatQuantity(D(row.loaded).plus(row.returned).toFixed(4))}
                    </Figure>
                  </td>
                  <td className="figure-cell px-1">
                    <Figure className="text-[16px]">
                      {formatQuantity(D(row.sold).plus(row.free).toFixed(4))}
                    </Figure>
                  </td>
                  <td className="figure-cell px-1">
                    <input
                      aria-label={`${t('close.counted')}, ${label}`}
                      inputMode="numeric"
                      dir="ltr"
                      value={counted[row.key] ?? ''}
                      className={cx(
                        'h-(--touch) w-full rounded-paper border-[1.5px] bg-sheet px-1.5 text-right font-figure text-[17px] font-semibold tabular-nums',
                        bad ? 'border-stamp' : 'border-ink3',
                      )}
                      onFocus={(event) => {
                        event.target.select();
                      }}
                      onChange={(event) => {
                        const value = digits(event.target.value, 7);
                        setCounted((c) => ({ ...c, [row.key]: value }));
                      }}
                    />
                  </td>
                  <td
                    className={cx(
                      'figure-cell ps-1 pe-4 font-semibold',
                      bad ? 'text-stamp' : 'text-ink2',
                    )}
                  >
                    <Figure className="text-[16px]">
                      {gap === null ? '·' : formatQuantity(gap.toFixed(4)).replace('-', '−')}
                    </Figure>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <CashCount counts={counts} onChange={setCounts} />
        {figures.checkCount > 0 && (
          <Row
            title={t('close.checks')}
            below={<Figure>{figures.checkCount}</Figure>}
            end={<Figure className="text-[16px]">{formatAmount(figures.checks.toFixed(2))}</Figure>}
          />
        )}
        <div className="px-4 py-4">
          <TextField
            label={t('close.odometer')}
            optional
            code
            inputMode="numeric"
            value={odometer}
            onChange={(event) => {
              setOdometer(digits(event.target.value, 7));
            }}
          />
        </div>
      </div>
      <CashTotals figures={figures} counted={cash.toFixed(2)}>
        {toCount === 0 &&
          [say('missing'), say('extra')].filter(Boolean).map((text) => (
            <p key={text} className="mt-1 text-[13.5px] text-stamp">
              {text}
            </p>
          ))}
      </CashTotals>
      {asking && (
        <ReasonSheet
          needed={hasGap}
          text={t('close.final')}
          reason={reason}
          onReason={setReason}
          busy={busy}
          onClose={() => {
            setAsking(false);
          }}
          onGo={() => void finish()}
        />
      )}
    </Screen>
  );
}

function CashTotals({
  figures,
  counted,
  children,
}: {
  figures: ReturnType<typeof cashSummary>;
  counted: string;
  children?: React.ReactNode;
}) {
  const t = useT();
  return (
    <Totals>
      <Total label={t('close.expected')} value={figures.expected.toFixed(2)} />
      <Total label={t('close.found')} value={counted} />
      {D(counted).isZero() && figures.expected.gt(0) ? (
        // An empty form is not a shortage yet.
        <p className="mt-1.5 border-t border-ink pt-2.5 pb-1 text-van-lg font-semibold">
          {t('close.cashToCount')}
        </p>
      ) : (
        <GrandTotal
          label={t(figures.isRounding ? 'close.rounding' : 'close.cashGap')}
          value={figures.difference.toFixed(2)}
          bad={figures.isGap}
        />
      )}
      {children}
    </Totals>
  );
}

/** Note by note. Nobody adds up a drawer in their head. */
function CashCount({ counts, onChange }: { counts: Counts; onChange: (counts: Counts) => void }) {
  const t = useT();
  return (
    <>
      <Heading>{t('close.cash')}</Heading>
      <table className="w-full table-fixed border-separate border-spacing-0">
        <thead>
          <tr className="text-[13px] text-ink2 [&>th]:border-b [&>th]:border-ink [&>th]:py-1.5 [&>th]:font-medium">
            <th scope="col" className="w-[36%] ps-4 text-start">
              {t('close.notes')}
            </th>
            <th scope="col" className="figure-cell w-[26%] px-1">
              {t('close.number')}
            </th>
            <th scope="col" className="figure-cell px-4">
              {t('close.value')}
            </th>
          </tr>
        </thead>
        <tbody>
          {NOTES.map((note) => {
            const count = counts[note] ?? 0;
            return (
              <tr key={note} className="[&>td]:border-b [&>td]:border-rule2 [&>td]:py-1">
                <td className="ps-4">
                  <Figure className="text-[16px]">{formatQuantity(note)}</Figure> {t('dza')}
                </td>
                <td className="figure-cell px-1">
                  <input
                    aria-label={`${t('close.number')}, ${note} ${t('dza')}`}
                    inputMode="numeric"
                    dir="ltr"
                    value={count === 0 ? '' : count.toString()}
                    className="h-(--touch) w-full rounded-paper border-[1.5px] border-ink3 bg-sheet px-2 text-right font-figure text-[17px] font-semibold tabular-nums"
                    onChange={(event) => {
                      onChange({ ...counts, [note]: Number(digits(event.target.value, 5)) });
                    }}
                  />
                </td>
                <td className="figure-cell px-4">
                  <Figure className={cx('text-[16px]', count === 0 && 'text-ink3')}>
                    {formatAmount(D(note).times(count.toString()).toFixed(2))}
                  </Figure>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

function ReasonSheet({
  needed,
  text,
  reason,
  onReason,
  busy,
  onClose,
  onGo,
}: {
  needed: boolean;
  text: string;
  reason: string;
  onReason: (reason: string) => void;
  busy: boolean;
  onClose: () => void;
  onGo: () => void;
}) {
  const t = useT();
  return (
    <Sheet
      title={t(needed ? 'close.reasonTitle' : 'close.go')}
      onClose={onClose}
      footer={
        <Big busy={busy} disabled={needed && reason.trim().length < 3} onClick={onGo}>
          {t('close.go')}
        </Big>
      }
    >
      <div className="grid gap-4 p-4">
        {needed && (
          <TextAreaField
            label={t('close.reason')}
            hint={t('close.reasonHint')}
            value={reason}
            maxLength={300}
            onChange={(event) => {
              onReason(event.target.value);
            }}
          />
        )}
        <p className="font-medium">{text}</p>
      </div>
    </Sheet>
  );
}

/** A tour that lasts several days closes its cash every evening. */
export function DayClosingScreen() {
  const { van, day } = useVan();
  const t = useT();
  const toast = useToast();
  const [, go] = useLocation();
  const { run, busy } = useAct();
  const { print } = usePrint();
  const [counts, setCounts] = useState<Counts>({});
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const { state } = day;
  if (!state) return null;
  const cash = countedCash(counts);
  const figures = cashSummary({ opening: state.cash.opening, rows: day.cash, counted: cash });
  const date = day.cash[0]?.businessDate ?? new Date(van.engine.now()).toISOString().slice(0, 10);
  return (
    <Screen
      title={t('close.dayTitle')}
      back="/"
      footer={
        <Big
          busy={busy}
          onClick={() => {
            setAsking(true);
          }}
        >
          {t(figures.isGap ? 'close.goReason' : 'close.go')}
        </Big>
      }
    >
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        <p className="border-b border-rule px-4 py-3 text-ink2">
          {t('close.dayText', { date: formatDate(date) })}
        </p>
        <CashCount counts={counts} onChange={setCounts} />
      </div>
      <CashTotals figures={figures} counted={cash.toFixed(2)} />
      {asking && (
        <ReasonSheet
          needed={figures.isGap}
          text={t('close.dayText', { date: formatDate(date) })}
          reason={reason}
          onReason={setReason}
          busy={busy}
          onClose={() => {
            setAsking(false);
          }}
          onGo={() =>
            void run(
              () => closeCashDay(van.engine, { counts, reason }),
              (result) => {
                void print([result.id]);
                toast(t('close.dayDone'));
                go('/', { replace: true });
              },
            )
          }
        />
      )}
    </Screen>
  );
}

/** The van is back. What to hand over, and whether the office has it all. */
export function ReturnedScreen() {
  const { van, day } = useVan();
  const t = useT();
  const { pending } = useLink(van).sync;
  const closing = day.journal.find((j) => j.kind === 'DAY_CLOSING');
  const z = closing?.print as
    | {
        readonly cash?: {
          readonly counted: string;
          readonly difference: string;
          readonly differenceReason: string | null;
        };
      }
    | undefined;
  const checks = sum(
    day.journal.filter((j) => j.kind === 'RECEIPT' && j.method === 'CHECK').map((j) => j.amount),
  );
  const gap = z?.cash?.difference ?? '0';
  // Without a reason, a difference is only centimes that nobody could pay.
  const isRounding = !D(gap).isZero() && !z?.cash?.differenceReason;
  return (
    <Screen
      title={t('close.done')}
      below={day.sections.tour?.number}
      end={<MenuButton />}
      banner={<LinkBanner />}
      footer={<Big onClick={() => void van.pull()}>{t('none.refresh')}</Big>}
    >
      <Notice tone={pending > 0 ? 'offline' : 'ok'}>
        {pending > 0 ? t('close.sending', { count: pending }) : t('close.sent')}
      </Notice>
      <div className="grid justify-items-center gap-1 border-b border-rule px-4 py-10 text-center">
        <p className="font-semibold text-ink2">
          {t(isRounding ? 'close.rounding' : 'close.cashGap')}
        </p>
        <Figure
          className={cx(
            'text-[56px] leading-none font-semibold',
            !D(gap).isZero() && !isRounding && 'text-stamp',
          )}
        >
          {signed(gap)}
        </Figure>
        <p className="mt-3 max-w-[34ch]">{t('close.doneText')}</p>
      </div>
      <Heading>{t('close.hand')}</Heading>
      <Row
        title={t('close.cash')}
        end={<Figure className="text-[16px]">{formatAmount(z?.cash?.counted ?? '0')}</Figure>}
      />
      <Row
        title={t('close.checks')}
        end={<Figure className="text-[16px]">{formatAmount(checks.toFixed(2))}</Figure>}
      />
      <Row title={t('journal.title')} href="/documents" />
    </Screen>
  );
}
