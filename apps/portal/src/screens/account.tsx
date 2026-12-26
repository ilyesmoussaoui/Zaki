import { formatDate, formatAmount } from '@zaki/i18n';
import {
  Amount,
  Button,
  Chip,
  cx,
  DateText,
  LoadingLine,
  saveFile,
  Section,
  useProblemText,
  useToast,
  type Tone,
} from '@zaki/ui';
import { compare, isNegative, isZero, negate, share, subtract } from '@zaki/ui/decimal';
import { useState } from 'react';
import { account, call, useApi, useApiPages, type Invoice } from '../api.js';
import { usePortalLocale } from '../language.js';
import { useT } from '../messages.js';
import { PAGES } from '../place.js';
import { ButtonLink, Refusal, Sheet, Waiting } from '../ui/kit.js';

export function AccountScreen() {
  const t = useT();
  const summary = useApi(account.summary, {});
  const data = summary.data;
  return (
    <div className="grid gap-4 lg:grid-cols-[360px_minmax(0,1fr)]">
      <div className="lg:sticky lg:top-4 lg:self-start">
        <div className="bg-carbon-deep px-4 pt-5 pb-5 text-sheet">
          <h1 className="text-name">{t('account.title')}</h1>
          <LoadingLine active={summary.isFetching} />
          {data && (
            <>
              <p className="mt-4 text-label text-carbon-soft">
                {t(
                  isZero(data.totalDue)
                    ? 'account.nothing'
                    : isNegative(data.totalDue)
                      ? 'account.credit'
                      : 'account.due',
                )}
              </p>
              <p className="text-net leading-tight font-semibold">
                <Amount value={isNegative(data.totalDue) ? negate(data.totalDue) : data.totalDue} />
              </p>
              <p className="text-label text-carbon-soft">
                {t('total.unit')} {t('account.asOf', { date: formatDate(data.asOf) })}
              </p>
            </>
          )}
        </div>
        {summary.error && <Refusal error={summary.error} onRetry={() => void summary.refetch()} />}
        {data && (
          <Sheet className="px-4 pt-2 pb-4">
            <Figures
              rows={[
                { label: t('account.invoiced'), value: data.invoiced },
                { label: t('account.overdue'), value: data.overdue, isBad: true },
                { label: t('account.uninvoiced'), value: data.uninvoiced },
                { label: t('account.checks'), value: data.checks },
              ]}
            />
            {data.credit && <Credit {...data.credit} />}
            <ButtonLink href={PAGES.statement} className="mt-4 w-full">
              {t('account.statement')}
            </ButtonLink>
          </Sheet>
        )}
      </div>
      <Sheet className="px-4 py-5">
        <Section title={t('account.open')}>
          {!data ? (
            <Waiting rows={2} />
          ) : data.open.length === 0 ? (
            <p className="py-4 text-ink2">{t('account.openNone')}</p>
          ) : (
            <ul>
              {data.open.map((item, index) => (
                <li
                  key={index}
                  className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 border-b border-rule2 py-3"
                >
                  <span className="figure justify-self-start font-semibold">
                    {item.reference ?? <span className="font-sans">{t('account.older')}</span>}
                  </span>
                  <Amount
                    value={item.left}
                    className="justify-self-end text-portal-lg font-semibold"
                  />
                  <span className="text-label text-ink2">
                    {item.daysOverdue > 0 ? (
                      <span className="font-medium text-stamp">
                        {t('account.late', { count: item.daysOverdue })}
                      </span>
                    ) : (
                      t('account.dueOn', { date: formatDate(item.dueDate) })
                    )}
                  </span>
                  {compare(item.left, item.amount) !== 0 && (
                    <span className="justify-self-end text-label text-ink2">
                      {t('account.of', { amount: formatAmount(item.amount) })}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Invoices />
      </Sheet>
    </div>
  );
}

function Figures({ rows }: { rows: readonly { label: string; value: string; isBad?: boolean }[] }) {
  return (
    <dl>
      {rows
        .filter(({ value }) => !isZero(value))
        .map(({ label, value, isBad }) => (
          <div
            key={label}
            className="flex items-baseline justify-between gap-4 border-b border-rule2 py-2.5"
          >
            <dt className={cx(isBad ? 'font-medium text-stamp' : 'text-ink2')}>{label}</dt>
            <dd className={cx(isBad && 'font-semibold text-stamp')}>
              <Amount value={value} />
            </dd>
          </div>
        ))}
    </dl>
  );
}

function Credit({ limit, available }: { limit: string; available: string }) {
  const t = useT();
  const used = Math.min(100, Math.max(0, share(subtract(limit, available), limit)));
  const isOver = isNegative(available);
  return (
    <div className="pt-4">
      <div className="mb-1.5 flex justify-between gap-4">
        <span className="text-ink2">{t('account.available')}</span>
        <Amount value={available} className={cx('font-semibold', isOver && 'text-stamp')} />
      </div>
      <div className="h-2 bg-rule2" aria-hidden>
        <div
          className={cx('h-full', isOver ? 'bg-stamp' : used >= 80 ? 'bg-warn' : 'bg-ink2')}
          style={{ inlineSize: `${used}%` }}
        />
      </div>
      <p className="mt-1.5 text-label text-ink2">
        {t('account.limit')} <Amount value={limit} />
      </p>
    </div>
  );
}

const PAID: Record<Invoice['state'], Tone> = {
  PAID: 'ok',
  PARTIAL: 'warn',
  UNPAID: 'sel',
  OVERDUE: 'bad',
  CANCELLED: 'mute',
};

function Invoices() {
  const t = useT();
  const list = useApiPages(account.invoices, { query: {} });
  return (
    <Section title={t('account.invoices')}>
      {list.error ? (
        <Refusal error={list.error} onRetry={() => void list.refetch()} />
      ) : !list.items ? (
        <Waiting rows={4} />
      ) : list.items.length === 0 ? (
        <p className="py-4 text-ink2">{t('account.invoicesNone')}</p>
      ) : (
        <ul>
          {list.items.map((invoice) => (
            <li
              key={invoice.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-b border-rule2 py-3 md:grid-cols-[minmax(0,1fr)_130px_140px_110px]"
            >
              <span className="min-w-0">
                <span
                  className={cx(
                    'figure font-semibold',
                    invoice.kind === 'AVOIR' && 'border-s-4 border-avoir ps-2',
                  )}
                >
                  {invoice.number}
                </span>
                <span className="block text-label text-ink2">
                  {invoice.kind === 'AVOIR' && <>{t('ledger.AVOIR')} · </>}
                  <DateText value={invoice.date} />
                </span>
              </span>
              <Amount
                value={invoice.amount}
                className="justify-self-end text-portal-lg md:order-3"
              />
              <span className="md:order-2">
                {invoice.kind === 'FACTURE' && (
                  <Chip tone={PAID[invoice.state]}>{t(`paid.${invoice.state}`)}</Chip>
                )}
              </span>
              <span className="justify-self-end md:order-4">
                <Download invoice={invoice} />
              </span>
            </li>
          ))}
        </ul>
      )}
      {list.hasNextPage && (
        <div className="grid place-items-center pt-4">
          <Button busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
            {t('action.loadMore')}
          </Button>
        </div>
      )}
    </Section>
  );
}

function Download({ invoice }: { invoice: Invoice }) {
  const t = useT();
  const locale = usePortalLocale();
  const toast = useToast();
  const problemText = useProblemText();
  const [isBusy, setBusy] = useState(false);
  return (
    <Button
      variant="quiet"
      busy={isBusy}
      aria-label={t('account.downloadName', { number: invoice.number })}
      onClick={() => {
        setBusy(true);
        call(account.invoiceFile, { params: { id: invoice.id }, query: { locale } })
          .then(saveFile, (error: unknown) => {
            toast(problemText(error), 'bad');
          })
          .finally(() => {
            setBusy(false);
          });
      }}
    >
      {t('account.download')}
    </Button>
  );
}
