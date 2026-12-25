import { api } from '@zaki/contracts';
import { formatInstant, formatLongDate, WILAYAS } from '@zaki/i18n';
import {
  Count,
  cx,
  DateText,
  ErrorNotice,
  GoLink,
  LoadingLine,
  Notice,
  Quantity,
  Rate,
  useLocale,
} from '@zaki/ui';
import {
  AgingBar,
  AlertItem,
  ClosingChip,
  DayBars,
  DaysLeft,
  Dinars,
  FigureLine,
  LotLines,
  TodaySales,
  useOwnerT,
} from '@zaki/ui/owner';
import type { ReactNode } from 'react';
import { useApi } from '../api.js';
import { add, isNegative, isPositive, isZero, round, subtract } from '../decimal.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import { alertHref } from './links.js';
import { useT } from './messages.js';

type Board = api.OwnerBoard;
const EVERY = 30_000;
const DEBTORS = 6;
const SUPPLIERS = 4;
const PRODUCTS = 6;

const timeOf = (instant: string): string => formatInstant(instant).slice(-5);

/** The company this evening, on one screen. It refreshes by itself. */
export function Dashboard() {
  const t = useOwnerT();
  const board = useApi(api.ownerDashboard.get, {}, { every: EVERY });
  if (!board.data) {
    return (
      <div className="flex-1 bg-sheet px-7 pt-6">
        {board.error ? (
          <ErrorNotice error={board.error} onRetry={() => void board.refetch()} />
        ) : (
          <LoadingLine active />
        )}
      </div>
    );
  }
  const { data } = board;
  return (
    <div className="flex flex-1 flex-col bg-sheet min-[1240px]:flex-row">
      <div className="min-w-0 flex-1 px-7 pt-6 pb-10">
        {board.isRefetchError && (
          <Notice tone="offline" className="mb-5">
            {t('board.stale', { time: timeOf(data.asOf) })}
          </Notice>
        )}
        <Row>
          <Sales board={data} />
          <DayBars days={data.days} className="h-[262px]" />
        </Row>
        <Row ruled>
          <div>
            <Collected board={data} />
            <Holdings board={data} />
          </div>
          <Receivables board={data} />
        </Row>
        <Row ruled>
          <Suppliers board={data} />
          <LowStock board={data} />
        </Row>
      </div>
      <aside className="shrink-0 bg-well px-7 pt-6 pb-10 min-[1240px]:w-[372px]">
        <div className="grid gap-x-10 gap-y-7 min-[760px]:grid-cols-2 min-[1240px]:grid-cols-1">
          <Tonight board={data} />
          {data.lots && (
            <section>
              <h2 className="mb-2 text-[17px]">{t('lots.title')}</h2>
              <LotLines lots={data.lots} />
              {data.lots.d30.value !== undefined && (
                <p className="mt-2 text-ink2">{t('lots.value')}</p>
              )}
            </section>
          )}
          <Closings board={data} />
        </div>
      </aside>
    </div>
  );
}

/** A narrow column of totals, and beside it what they are made of. */
const Row = ({ children, ruled = false }: { children: ReactNode; ruled?: boolean }) => (
  <section
    className={cx(
      'grid gap-x-10 gap-y-8 min-[900px]:grid-cols-[minmax(250px,34%)_minmax(0,1fr)]',
      ruled && 'mt-8 border-t-2 border-ink pt-5',
    )}
  >
    {children}
  </section>
);

function Sales({ board: { sales, days, date, asOf } }: { board: Board }) {
  const t = useOwnerT();
  const { locale } = useLocale();
  return (
    <div className="min-w-0">
      <h1 className="text-[17px]">{t('sales.title')}</h1>
      <p className="mt-0.5 text-[13px] text-ink2 first-letter:uppercase">
        {formatLongDate(date, locale)}. {t('board.updated', { time: timeOf(asOf) })}
      </p>
      <div className="mt-2 mb-4">
        <TodaySales
          days={days}
          ttc={sales.ttc}
          className="text-[clamp(52px,5.4vw,76px)] leading-[1.1]"
        />
      </div>
      {sales.margin && (
        <>
          <FigureLine
            label={t('sales.margin')}
            note={
              sales.margin.waiting > 0
                ? t('sales.waiting', { count: sales.margin.waiting })
                : undefined
            }
          >
            <Dinars
              value={sales.margin.amount}
              className={cx(isNegative(sales.margin.amount) && 'text-stamp')}
            />
          </FigureLine>
          {sales.margin.rate !== null && (
            <FigureLine label={t('sales.marginRate')}>
              <Rate value={round(sales.margin.rate, 1)} />
            </FigureLine>
          )}
        </>
      )}
      <FigureLine label={t('sales.invoices')}>
        <Count value={sales.invoices} />
      </FigureLine>
      {sales.avoirs > 0 && (
        <FigureLine label={t('sales.avoirs', { count: sales.avoirs })}>
          <Dinars value={sales.avoirsTtc} />
        </FigureLine>
      )}
      {!isZero(sales.deliveredTtc) && (
        <FigureLine label={t('sales.delivered')}>
          <Dinars value={sales.deliveredTtc} />
        </FigureLine>
      )}
    </div>
  );
}

/** A total in large figures over the places it is made of. */
function Total({ title, value, children }: { title: string; value: string; children: ReactNode }) {
  return (
    <>
      <h2 className="text-[17px]">{title}</h2>
      <p className="mt-1 mb-3 rtl:text-right">
        <Dinars
          value={value}
          className={cx('text-net leading-[1.1] font-semibold', isNegative(value) && 'text-stamp')}
        />
      </p>
      {children}
    </>
  );
}

function Collected({ board: { collected } }: { board: Board }) {
  const t = useOwnerT();
  return (
    <div>
      <Total title={t('collected.title')} value={collected.total}>
        <FigureLine label={t('money.cash')}>
          <Dinars value={collected.cash} />
        </FigureLine>
        <FigureLine label={t('money.bank')}>
          <Dinars value={collected.bank} />
        </FigureLine>
        {collected.checks !== undefined && (
          <FigureLine label={t('money.checks')}>
            <Dinars value={collected.checks} />
          </FigureLine>
        )}
      </Total>
    </div>
  );
}

/** What can be spent now. A check is money only once the bank has paid it. */
function Holdings({ board: { holdings } }: { board: Board }) {
  const t = useOwnerT();
  return (
    <div className="mt-7">
      <Total title={t('holdings.title')} value={add(holdings.cash, holdings.bank)}>
        <FigureLine label={t('money.cash')}>
          <Dinars value={holdings.cash} />
        </FigureLine>
        <FigureLine label={t('money.bank')}>
          <Dinars value={holdings.bank} />
        </FigureLine>
        {holdings.checks !== undefined && (
          <FigureLine label={<span className="text-ink2">{t('holdings.checks')}</span>}>
            <Dinars value={holdings.checks} className="font-medium text-ink2" />
          </FigureLine>
        )}
      </Total>
    </div>
  );
}

/** What the next seven days will take from it. */
function Suppliers({ board: { holdings, toPay } }: { board: Board }) {
  const t = useOwnerT();
  const names = useNames();
  const items = toPay.items.slice(0, SUPPLIERS);
  const left = subtract(add(holdings.cash, holdings.bank), toPay.total);
  return (
    <div>
      <div className="mb-1 flex items-baseline justify-between gap-4">
        <h2 className="text-[17px]">{t('toPay.title')}</h2>
        {toPay.count > 0 && <Dinars value={toPay.total} className="text-[19px] font-semibold" />}
      </div>
      {toPay.count === 0 ? (
        <p className="text-ink2">{t('toPay.none')}</p>
      ) : (
        <>
          {items.map((item) => (
            <FigureLine
              key={item.id}
              label={<bdi>{names(item.supplier.name, item.supplier.nameAr)}</bdi>}
              note={<DateText value={item.dueDate} />}
            >
              <Dinars value={item.amount} />
            </FigureLine>
          ))}
          {toPay.count > items.length && (
            <p className="border-b border-rule2 py-[7px] text-ink2">
              {t('toPay.more', { count: toPay.count - items.length })}
            </p>
          )}
          <FigureLine label={<b className="font-semibold">{t('toPay.left')}</b>}>
            <Dinars value={left} className={cx(isNegative(left) && 'text-stamp')} />
          </FigureLine>
        </>
      )}
    </div>
  );
}

const TH = 'h-7 border-b border-ink text-[13px] font-medium text-ink2';
const TD = 'h-[38px] border-b border-rule2';

function Receivables({ board: { receivables } }: { board: Board }) {
  const t = useOwnerT();
  const names = useNames();
  const { can } = useSession();
  const { locale } = useLocale();
  const debtors = receivables.debtors.slice(0, DEBTORS);
  if (!isPositive(receivables.total)) {
    return (
      <div>
        <h2 className="text-[17px]">{t('due.title')}</h2>
        <p className="mt-2 text-ink2">{t('due.none')}</p>
      </div>
    );
  }
  return (
    <div className="min-w-0">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 className="text-[17px]">{t('due.title')}</h2>
        <Dinars value={receivables.total} className="text-[19px] font-semibold" />
      </div>
      <AgingBar receivables={receivables} />
      {debtors.length === 0 ? (
        <p className="mt-4 text-ink2">{t('due.noneLate')}</p>
      ) : (
        <table className="mt-4 w-full table-fixed border-separate border-spacing-0">
          <thead>
            <tr>
              <th scope="col" className={cx(TH, 'w-[48%] text-start')}>
                {t('due.debtors')}
              </th>
              <th scope="col" className={cx(TH, 'w-[20%] text-start')}>
                {t('due.wilaya')}
              </th>
              <th scope="col" className={cx(TH, 'figure-cell w-[20%]')}>
                {t('due.amount')}
              </th>
              <th scope="col" className={cx(TH, 'figure-cell w-[12%]')}>
                {t('due.days')}
              </th>
            </tr>
          </thead>
          <tbody>
            {debtors.map((client) => {
              const name = <bdi>{names(client.name, client.nameAr)}</bdi>;
              const wilaya = WILAYAS[client.wilayaCode ?? ''];
              return (
                <tr key={client.clientId}>
                  <td className={cx(TD, 'truncate pe-3')}>
                    {can(api.clients.statement) ? (
                      <GoLink href={`/clients/statements/${client.clientId}`}>{name}</GoLink>
                    ) : (
                      name
                    )}
                  </td>
                  <td className={cx(TD, 'truncate pe-3 text-ink2')}>
                    {wilaya?.[locale === 'ar' ? 'ar' : 'fr']}
                  </td>
                  <td className={cx(TD, 'figure-cell text-[16px]')}>
                    <Dinars value={client.overdue} />
                  </td>
                  <td
                    className={cx(
                      TD,
                      'figure-cell text-[16px]',
                      client.daysLate > 90 && 'font-semibold text-stamp',
                    )}
                  >
                    <Count value={client.daysLate} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

function LowStock({ board: { lowStock } }: { board: Board }) {
  const t = useOwnerT();
  const names = useNames();
  return (
    <div className="min-w-0">
      <div className="mb-1 flex items-baseline justify-between gap-4">
        <h2 className="text-[17px]">{t('stock.title')}</h2>
        {lowStock.count > 0 && (
          <span className="font-semibold">{t('stock.count', { count: lowStock.count })}</span>
        )}
      </div>
      {lowStock.count === 0 ? (
        <p className="mt-2 text-ink2">{t('stock.none')}</p>
      ) : (
        <table className="w-full table-fixed border-separate border-spacing-0">
          <thead>
            <tr>
              <th scope="col" className={cx(TH, 'w-[48%] text-start')}>
                {t('stock.product')}
              </th>
              <th scope="col" className={cx(TH, 'figure-cell w-[16%]')}>
                {t('stock.onHand')}
              </th>
              <th scope="col" className={cx(TH, 'figure-cell w-[16%]')}>
                {t('stock.minimum')}
              </th>
              <th scope="col" className={cx(TH, 'w-[20%] text-end')}>
                {t('stock.left')}
              </th>
            </tr>
          </thead>
          <tbody>
            {lowStock.items.slice(0, PRODUCTS).map((item) => (
              <tr key={item.productId}>
                <td className={cx(TD, 'truncate pe-3')}>
                  <bdi>{names(item.name, item.nameAr)}</bdi>
                </td>
                <td className={cx(TD, 'figure-cell text-[16px] font-semibold')}>
                  <Quantity value={item.onHand} />
                </td>
                <td className={cx(TD, 'figure-cell text-[16px] text-ink2')}>
                  <Quantity value={item.minimum} />
                </td>
                <td className={cx(TD, 'text-end')}>
                  <DaysLeft item={item} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Tonight({ board: { alerts } }: { board: Board }) {
  const t = useOwnerT();
  const own = useT();
  const { can } = useSession();
  // Absent for a person who may not read alerts: the whole subject goes.
  if (!alerts) return null;
  return (
    <section className="min-[760px]:max-[1239px]:row-span-2">
      <h2 className="border-b-2 border-ink pb-2.5 text-[17px]">{t('alerts.title')}</h2>
      {alerts.length === 0 ? (
        <p className="py-3 text-ink2">{t('alerts.none')}</p>
      ) : (
        <ul>
          {alerts.map((alert) => {
            const href = alertHref(alert, can);
            return (
              <AlertItem
                key={alert.id}
                alert={alert}
                time={<span className="figure">{timeOf(alert.at)}</span>}
                action={href && <GoLink href={href}>{own('alert.open')}</GoLink>}
              />
            );
          })}
        </ul>
      )}
      <p className="mt-2">
        <GoLink href="/owner/alerts">{t('alerts.all')}</GoLink>
      </p>
    </section>
  );
}

function Closings({ board: { closings } }: { board: Board }) {
  const t = useOwnerT();
  const names = useNames();
  if (closings.length === 0) return null;
  return (
    <section>
      <h2 className="mb-2 text-[17px]">{t('closings.title')}</h2>
      {closings.map((closing) => (
        <div
          key={closing.accountId}
          className="flex items-center justify-between gap-3 border-b border-rule2 py-[7px]"
        >
          <bdi className="min-w-0 truncate">{names(closing.name, closing.nameAr)}</bdi>
          <ClosingChip closing={closing} />
        </div>
      ))}
    </section>
  );
}
