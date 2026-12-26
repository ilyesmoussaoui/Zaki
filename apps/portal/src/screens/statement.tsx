import { algiersDate, formatAmount, formatDate } from '@zaki/i18n';
import { Amount, Button, cx, DateField, DateText, LoadingLine } from '@zaki/ui';
import { isNegative, isZero, negate } from '@zaki/ui/decimal';
import { useState } from 'react';
import { Link } from 'wouter';
import { account, useApi } from '../api.js';
import { useMe } from '../me.js';
import { useT } from '../messages.js';
import { PAGES } from '../place.js';
import { Name, Refusal, Sheet, Waiting } from '../ui/kit.js';

/** The first day of the month, some months back. */
export function monthStart(today: string, monthsBack: number): string {
  const [year = 0, month = 1] = today.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1 - monthsBack, 1)).toISOString().slice(0, 10);
}

export function StatementScreen() {
  const t = useT();
  const { client, supplier } = useMe();
  const today = algiersDate(new Date());
  const [from, setFrom] = useState(() => monthStart(today, 2));
  const [to, setTo] = useState(today);
  const period = account.statement.query.safeParse({ from, to });
  const isOrdered = period.success && period.data.from <= period.data.to;
  const [shown, setShown] = useState({ from, to });
  if (isOrdered && (shown.from !== from || shown.to !== to)) setShown({ from, to });
  const result = useApi(account.statement, { query: shown }, { keepPrevious: true });
  const data = result.data;
  const presets = [
    { label: t('statement.month'), from: monthStart(today, 0) },
    { label: t('statement.quarter'), from: monthStart(today, 2) },
    { label: t('statement.year'), from: `${today.slice(0, 4)}-01-01` },
  ];
  return (
    <>
      <p className="px-4 py-3 lg:px-0 lg:pt-0 print:hidden">
        <Link
          href={PAGES.account}
          className="inline-block py-1 font-medium text-carbon underline underline-offset-3"
        >
          {t('account.title')}
        </Link>
      </p>
      <Sheet className="px-4 py-5">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-title">{t('account.statement')}</h1>
            <p className="mt-1 text-ink2">
              <Name of={client} />
              <span className="hidden print:inline">
                {' · '}
                <Name of={supplier} />
                {' · '}
                <span className="figure">
                  {formatDate(shown.from)} / {formatDate(shown.to)}
                </span>
              </span>
            </p>
          </div>
          <Button
            className="print:hidden"
            onClick={() => {
              window.print();
            }}
          >
            {t('statement.print')}
          </Button>
        </div>
        <div className="mt-4 flex flex-wrap items-end gap-3 print:hidden">
          <DateField
            label={t('statement.from')}
            value={from}
            onChange={setFrom}
            className="w-36"
            error={period.success && !isOrdered ? t('statement.order') : undefined}
          />
          <DateField label={t('statement.to')} value={to} onChange={setTo} className="w-36" />
          <div role="group" aria-label={t('statement.period')} className="flex flex-wrap gap-2">
            {presets.map((preset) => (
              <button
                key={preset.from}
                type="button"
                aria-pressed={from === preset.from && to === today}
                className={cx(
                  'h-(--control) rounded-paper border px-3',
                  from === preset.from && to === today
                    ? 'border-ink bg-ink font-semibold text-sheet'
                    : 'border-rule hover:border-ink3',
                )}
                onClick={() => {
                  setFrom(preset.from);
                  setTo(today);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-5">
          <LoadingLine active={result.isFetching} />
          {result.error && <Refusal error={result.error} onRetry={() => void result.refetch()} />}
          {!data && !result.error && <Waiting />}
        </div>
        {data && (
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-y border-ink text-start text-label text-ink2 [&>th]:py-1.5 [&>th]:font-normal">
                <th className="text-start">{t('statement.date')}</th>
                <th className="text-start">{t('statement.what')}</th>
                <th className="figure-cell hidden md:table-cell print:table-cell">
                  {t('statement.debit')}
                </th>
                <th className="figure-cell hidden md:table-cell print:table-cell">
                  {t('statement.creditColumn')}
                </th>
                <th className="figure-cell">{t('statement.balance')}</th>
              </tr>
            </thead>
            <tbody className="[&_td]:border-b [&_td]:border-rule2 [&_td]:py-2.5 [&_td]:pe-3 [&_td]:align-top [&_td:last-child]:pe-0">
              <tr className="font-medium">
                <td>
                  <DateText value={data.from} />
                </td>
                <td colSpan={1}>{t('statement.opening')}</td>
                <td className="hidden md:table-cell print:table-cell" />
                <td className="hidden md:table-cell print:table-cell" />
                <td className="figure-cell">
                  <Amount value={data.openingBalance} />
                </td>
              </tr>
              {data.lines.map((line, index) => (
                <tr key={index}>
                  <td>
                    <DateText value={line.date} />
                  </td>
                  <td>
                    {t(`ledger.${line.kind}`)}
                    {line.reference && (
                      <span className="block text-label text-ink2">
                        <span className="figure">{line.reference}</span>
                      </span>
                    )}
                    {/* A phone has no room for two more columns. */}
                    <span className="block text-label font-medium md:hidden print:hidden">
                      <span className="figure">
                        {isZero(line.debit)
                          ? `− ${formatAmount(line.credit)}`
                          : `+ ${formatAmount(line.debit)}`}
                      </span>
                    </span>
                  </td>
                  <td className="figure-cell hidden md:table-cell print:table-cell">
                    {!isZero(line.debit) && <Amount value={line.debit} />}
                  </td>
                  <td className="figure-cell hidden md:table-cell print:table-cell">
                    {!isZero(line.credit) && <Amount value={line.credit} />}
                  </td>
                  <td className="figure-cell">
                    <Amount value={line.balance} />
                  </td>
                </tr>
              ))}
              {data.lines.length === 0 && (
                <tr>
                  <td colSpan={5} className="text-ink2">
                    {t('statement.none')}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}
        {data && (
          <dl className="ms-auto mt-4 max-w-[420px]">
            {[
              { label: t('statement.closing'), value: data.closingBalance },
              ...(isZero(data.uninvoicedDeliveries)
                ? []
                : [
                    { label: t('account.uninvoiced'), value: data.uninvoicedDeliveries },
                    isNegative(data.totalDue)
                      ? { label: t('account.credit'), value: negate(data.totalDue) }
                      : { label: t('account.due'), value: data.totalDue },
                  ]),
            ].map((row, index, rows) => (
              <div
                key={row.label}
                className={cx(
                  'flex justify-between gap-4 py-2',
                  index === rows.length - 1 && 'border-t border-ink text-portal-lg font-semibold',
                )}
              >
                <dt>{row.label}</dt>
                <dd>
                  <Amount value={row.value} />
                </dd>
              </div>
            ))}
          </dl>
        )}
      </Sheet>
    </>
  );
}
