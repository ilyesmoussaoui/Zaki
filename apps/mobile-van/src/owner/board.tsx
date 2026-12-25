import { api, ApiError } from '@zaki/contracts';
import { formatInstant, formatLongDate, formatQuantity } from '@zaki/i18n';
import {
  Count,
  cx,
  DateText,
  ErrorNotice,
  Figure,
  LoadingLine,
  Notice,
  Rate,
  textLink,
  useLocale,
} from '@zaki/ui';
import { add, isNegative, isPositive, isZero, round, subtract } from '@zaki/ui/decimal';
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
import { useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { LanguageChoice } from '../language.js';
import { Big, Screen, Sheet } from '../ui/kit.js';
import { useApi, type Me } from './api.js';
import { useLogout } from './logout.js';
import { useT } from './messages.js';
import { OWNER_PATH } from './place.js';

type Board = api.OwnerBoard;
type Dossier = Me['dossiers'][number];
/** Mobile data costs money, and nobody watches a phone for longer than a minute. */
const EVERY = 60_000;

const timeOf = (instant: string): string => formatInstant(instant).slice(-5);

function useNames() {
  const { locale } = useLocale();
  return (fr: string, ar: string | null): string => (locale === 'ar' && ar) || fr;
}

/** The whole company in one scroll, the most urgent first. */
export function BoardScreen({
  me,
  dossier,
  dossiers,
  onDossier,
  closed,
}: {
  me: Me;
  dossier: Dossier;
  dossiers: readonly Dossier[];
  onDossier: (id: string) => void;
  /** Shown instead when the server does not know the board for this person. */
  closed: ReactNode;
}) {
  const t = useOwnerT();
  const own = useT();
  const names = useNames();
  const { locale } = useLocale();
  const [open, setOpen] = useState(false);
  const board = useApi(api.ownerDashboard.get, {}, { every: EVERY });
  const { data, error } = board;
  if (error instanceof ApiError && [403, 404].includes(error.problem.status)) return closed;
  return (
    <Screen
      title={<bdi>{names(dossier.legalName, dossier.legalNameAr)}</bdi>}
      below={
        data && (
          <span className="inline-block first-letter:uppercase">
            {formatLongDate(data.date, locale)}
            {locale === 'ar' ? '، ' : ', '}
            <Figure>{timeOf(data.asOf)}</Figure>
          </span>
        )
      }
      end={
        <button
          type="button"
          aria-label={own('account.title')}
          className="-me-2 grid size-(--touch) shrink-0 place-items-center"
          onClick={() => {
            setOpen(true);
          }}
        >
          <svg viewBox="0 0 24 24" className="size-6" fill="none" aria-hidden>
            <path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" strokeWidth="2.2" />
          </svg>
        </button>
      }
      banner={
        data &&
        board.isRefetchError && (
          <Notice tone="offline" className="px-4">
            {t('board.stale', { time: timeOf(data.asOf) })}
          </Notice>
        )
      }
    >
      <LoadingLine active={board.isPending} />
      {!data && error && <ErrorNotice error={error} onRetry={() => void board.refetch()} />}
      {data && <Figures board={data} />}
      {open && (
        <Account
          me={me}
          dossier={dossier}
          dossiers={dossiers}
          onDossier={onDossier}
          onClose={() => {
            setOpen(false);
          }}
        />
      )}
    </Screen>
  );
}

/** One subject, ruled off from the one before. */
const Part = ({
  title,
  end,
  children,
}: {
  title: string;
  end?: ReactNode;
  children: ReactNode;
}) => (
  <section className="px-4 pt-6">
    <div className="mb-1.5 flex items-baseline justify-between gap-3">
      <h2 className="text-van-lg">{title}</h2>
      {end}
    </div>
    {children}
  </section>
);
const Total = ({ value }: { value: string }) => (
  <Dinars
    value={value}
    className={cx('text-[19px] font-semibold', isNegative(value) && 'text-stamp')}
  />
);

function Figures({ board }: { board: Board }) {
  const t = useOwnerT();
  const names = useNames();
  const { sales, collected, holdings, receivables, toPay, lowStock, lots, closings } = board;
  const available = add(holdings.cash, holdings.bank);
  return (
    <div className="pb-[max(28px,env(safe-area-inset-bottom))]">
      <section className="px-4 pt-5">
        <h2 className="text-van-lg">{t('sales.title')}</h2>
        <div className="mt-1 mb-5">
          <TodaySales
            days={board.days}
            ttc={sales.ttc}
            className="text-[clamp(44px,16.4vw,72px)] leading-[1.1]"
          />
        </div>
        <DayBars days={board.days.slice(-7)} className="h-[120px]" />
      </section>

      <section className="px-4 pt-5">
        {sales.margin && (
          <FigureLine
            label={t('sales.margin')}
            note={
              sales.margin.waiting > 0
                ? t('sales.waiting', { count: sales.margin.waiting })
                : sales.margin.rate !== null && <Rate value={round(sales.margin.rate, 1)} />
            }
          >
            <Total value={sales.margin.amount} />
          </FigureLine>
        )}
        <FigureLine label={t('sales.invoices')}>
          <Count value={sales.invoices} />
        </FigureLine>
        {!isZero(sales.deliveredTtc) && (
          <FigureLine label={t('sales.delivered')}>
            <Dinars value={sales.deliveredTtc} />
          </FigureLine>
        )}
        <FigureLine label={t('collected.short')} total>
          <Dinars value={collected.total} />
        </FigureLine>
        <FigureLine label={t('money.cash')} sub>
          <Dinars value={collected.cash} />
        </FigureLine>
        <FigureLine label={t('money.bank')} sub>
          <Dinars value={collected.bank} />
        </FigureLine>
        {collected.checks !== undefined && (
          <FigureLine label={t('money.checks')} sub>
            <Dinars value={collected.checks} />
          </FigureLine>
        )}
      </section>

      <Part title={t('due.title')} end={<Total value={receivables.total} />}>
        {isPositive(receivables.total) ? (
          <Receivables receivables={receivables} />
        ) : (
          <p className="text-ink2">{t('due.none')}</p>
        )}
      </Part>

      {board.alerts && <Tonight alerts={board.alerts} />}

      <Part title={t('holdings.title')} end={<Total value={available} />}>
        <FigureLine label={t('money.cash')} sub>
          <Dinars value={holdings.cash} />
        </FigureLine>
        <FigureLine label={t('money.bank')} sub>
          <Dinars value={holdings.bank} />
        </FigureLine>
        {holdings.checks !== undefined && (
          <FigureLine label={t('holdings.checks')} sub>
            <Dinars value={holdings.checks} />
          </FigureLine>
        )}
      </Part>

      <Part title={t('toPay.title')} end={toPay.count > 0 && <Total value={toPay.total} />}>
        {toPay.count === 0 ? (
          <p className="text-ink2">{t('toPay.none')}</p>
        ) : (
          <>
            {toPay.items.slice(0, 3).map((item) => (
              <FigureLine
                key={item.id}
                label={<bdi>{names(item.supplier.name, item.supplier.nameAr)}</bdi>}
                note={<DateText value={item.dueDate} />}
              >
                <Dinars value={item.amount} />
              </FigureLine>
            ))}
            {toPay.count > 3 && (
              <p className="border-b border-rule2 py-[7px] text-ink2">
                {t('toPay.more', { count: toPay.count - 3 })}
              </p>
            )}
            <FigureLine label={<b className="font-semibold">{t('toPay.left')}</b>}>
              <Total value={subtract(available, toPay.total)} />
            </FigureLine>
          </>
        )}
      </Part>

      <Part
        title={t('stock.title')}
        end={
          lowStock.count > 0 && (
            <b className="font-semibold">{t('stock.count', { count: lowStock.count })}</b>
          )
        }
      >
        {lowStock.count === 0 && <p className="text-ink2">{t('stock.none')}</p>}
        {lowStock.items.slice(0, 5).map((item) => (
          <div
            key={item.productId}
            className="flex items-baseline justify-between gap-3 border-b border-rule2 py-[7px]"
          >
            <span className="min-w-0">
              <bdi>{names(item.name, item.nameAr)}</bdi>
              <span className="block text-label text-ink2">
                {t('stock.levels', {
                  onHand: formatQuantity(item.onHand),
                  minimum: formatQuantity(item.minimum),
                })}
              </span>
            </span>
            <span className="shrink-0">
              <DaysLeft item={item} />
            </span>
          </div>
        ))}
      </Part>

      {lots && (
        <Part title={t('lots.title')}>
          <LotLines lots={lots} />
        </Part>
      )}

      {closings.length > 0 && (
        <Part title={t('closings.title')}>
          {closings.map((closing) => (
            <div
              key={closing.accountId}
              className="flex min-h-11 items-center justify-between gap-3 border-b border-rule2 py-1.5"
            >
              <bdi className="min-w-0 truncate">{names(closing.name, closing.nameAr)}</bdi>
              <ClosingChip closing={closing} />
            </div>
          ))}
        </Part>
      )}
    </div>
  );
}

function Receivables({ receivables }: { receivables: Board['receivables'] }) {
  const t = useOwnerT();
  const names = useNames();
  return (
    <>
      <AgingBar receivables={receivables} legend={false} />
      {isPositive(receivables.over90) && (
        <p className="mt-2 text-ink2">
          <Dinars value={receivables.over90} className="font-semibold text-stamp" />{' '}
          {t('due.late90')}
        </p>
      )}
      {receivables.debtors.length > 0 && (
        <>
          <h3 className="mt-3 border-b border-ink pb-1 text-[13px] font-medium text-ink2">
            {t('due.debtors')}
          </h3>
          {receivables.debtors.slice(0, 4).map((client) => (
            <FigureLine
              key={client.clientId}
              label={<bdi>{names(client.name, client.nameAr)}</bdi>}
              note={
                <span className={cx(client.daysLate > 90 && 'font-semibold text-stamp')}>
                  {t('due.daysLate', { count: client.daysLate })}
                </span>
              }
            >
              <Dinars value={client.overdue} />
            </FigureLine>
          ))}
        </>
      )}
    </>
  );
}

function Tonight({ alerts }: { alerts: NonNullable<Board['alerts']> }) {
  const t = useOwnerT();
  return (
    <section className="mt-6 bg-well px-4 pt-4 pb-3">
      <h2 className="border-b-2 border-ink pb-2 text-van-lg">{t('alerts.title')}</h2>
      {alerts.length === 0 && <p className="py-3 text-ink2">{t('alerts.none')}</p>}
      <ul>
        {alerts.map((alert) => (
          <AlertItem
            key={alert.id}
            alert={alert}
            time={<span className="figure">{timeOf(alert.at)}</span>}
          />
        ))}
      </ul>
      <Link href={`${OWNER_PATH}/alertes`} className={`${textLink} inline-block py-2.5`}>
        {t('alerts.all')}
      </Link>
    </section>
  );
}

function Account({
  me,
  dossier,
  dossiers,
  onDossier,
  onClose,
}: {
  me: Me;
  dossier: Dossier;
  dossiers: readonly Dossier[];
  onDossier: (id: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const names = useNames();
  const logout = useLogout();
  return (
    <Sheet
      title={<bdi>{names(me.user.fullName, me.user.fullNameAr)}</bdi>}
      onClose={onClose}
      footer={
        <Big
          tone="outline"
          busy={logout.isPending}
          onClick={() => {
            logout.mutate({});
          }}
        >
          {t('action.logout')}
        </Big>
      }
    >
      <div className="grid gap-5 p-4">
        {dossiers.length > 1 && (
          <fieldset>
            <legend className="mb-1 font-semibold">{t('account.company')}</legend>
            {dossiers.map((item) => (
              <label
                key={item.id}
                className="flex min-h-[50px] items-center gap-3 border-b border-rule2"
              >
                <input
                  type="radio"
                  name="dossier"
                  className="size-5 accent-carbon"
                  checked={item.id === dossier.id}
                  onChange={() => {
                    onDossier(item.id);
                    onClose();
                  }}
                />
                <bdi>{names(item.legalName, item.legalNameAr)}</bdi>
              </label>
            ))}
          </fieldset>
        )}
        <div className="flex items-center justify-between gap-3">
          <span className="font-semibold">{t('language.label')}</span>
          <LanguageChoice tone="light" />
        </div>
        {logout.error && <ErrorNotice error={logout.error} />}
        <p className="text-ink2">{t('account.install')}</p>
      </div>
    </Sheet>
  );
}
