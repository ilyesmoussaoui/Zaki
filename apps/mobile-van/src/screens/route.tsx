import type { TourClient } from '@zaki/contracts';
import { D, sum } from '@zaki/fiscal-engine';
import { algiersDate, formatAmount, formatCount, formatLongDate } from '@zaki/i18n';
import { Chip, cx, Figure, useLocale } from '@zaki/ui';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import { useVan } from '../day.js';
import { addStop, arrive, collectedTotal, type VisitRow } from '../engine/index.js';
import { useT } from '../messages.js';
import { LinkBanner } from '../ui/banner.js';
import { matches, useAct, useName } from '../ui/helpers.js';
import { Big, Row, Screen } from '../ui/kit.js';
import { currentPosition } from '../ui/position.js';
import { MenuButton } from './menu.js';

const isDone = (v: VisitRow) => v.outcome !== 'PENDING' && v.leftAt !== null;
/** The visit under way, else the first one not made yet. */
export const nextVisit = (visits: readonly VisitRow[]): VisitRow | undefined =>
  visits.find((v) => v.arrivedAt !== null && v.leftAt === null) ?? visits.find((v) => !isDone(v));

/** Starts a visit: time, position, then the client's page. */
export function useVisit() {
  const { van, day } = useVan();
  const [, go] = useLocation();
  const { run, busy } = useAct();
  const start = (visitId: string) =>
    run(
      async () => {
        await arrive(van.engine, { visitId, gps: null });
        if (day.sections.features?.flags.enable_van_gps_tracking) {
          // The position may take seconds to come. Selling does not wait for it.
          void currentPosition(van.engine.now).then(async (gps) => {
            const visit = await van.engine.db.visits.get(visitId);
            if (gps && visit?.leftAt === null) await van.engine.db.visits.update(visitId, { gps });
          });
        }
      },
      () => {
        go(`/client/${visitId}`);
      },
    );
  return { start, busy };
}

export function RouteScreen() {
  const { day } = useVan();
  const t = useT();
  const name = useName();
  const { locale } = useLocale();
  const [, go] = useLocation();
  const { start, busy } = useVisit();
  const { tour } = day.sections;
  const { visits, stock } = day;
  const now = nextVisit(visits);
  const current = useRef<HTMLButtonElement>(null);
  const nowId = now?.id;
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'center' });
  }, [nowId]);
  if (!tour) return null;

  const visited = visits.filter((v) => v.outcome !== 'PENDING').length;
  const loaded = sum(stock.map((s) => D(s.loaded)));
  const left = sum(stock.map((s) => D(s.onHand)));
  const percent = loaded.isZero() ? '0' : left.div(loaded).times(100).toFixed(0);
  const running = now && now.arrivedAt !== null && now.leftAt === null;
  return (
    <Screen
      title={tour.route ? t('tour.title', { route: tour.route.name }) : t('tour.titlePlain')}
      below={
        <>
          <bdi>{tour.vehicle.label ?? tour.vehicle.plate}</bdi>, <bdi>{tour.driver.fullName}</bdi>.{' '}
          <span className="first-letter:uppercase">{formatLongDate(tour.tourDate, locale)}</span>
        </>
      }
      end={<MenuButton />}
      banner={<LinkBanner />}
      footer={
        now ? (
          <Big
            busy={busy}
            onClick={() => {
              if (running) go(`/client/${now.id}`);
              else void start(now.id);
            }}
          >
            {t(running ? 'tour.resume' : 'tour.start')}
          </Big>
        ) : (
          <Big
            onClick={() => {
              go('/cloture');
            }}
          >
            {t('tour.allDone')}
          </Big>
        )
      }
    >
      <div className="sticky top-0 z-10 flex justify-between gap-3 border-b border-rule bg-sheet px-4 py-3">
        <Stat label={t('tour.visited')}>
          {visited} / {visits.length}
        </Stat>
        <Stat label={t('tour.collected')}>
          {formatCount(BigInt(collectedTotal(visits).toFixed(0)))}
        </Stat>
        <Stat label={t('tour.stockLeft')}>{percent} %</Stat>
      </div>
      <ol>
        {visits.map((visit, index) => {
          const client = day.clients.get(visit.clientId);
          if (!client) return null;
          const isNow = visit.id === now?.id;
          const done = isDone(visit);
          const sale = visit.outcome === 'SALE';
          return (
            <li key={visit.id}>
              <button
                ref={isNow ? current : undefined}
                type="button"
                aria-current={isNow ? 'step' : undefined}
                disabled={busy}
                className={cx(
                  'grid w-full grid-cols-[34px_minmax(0,1fr)_auto] items-center gap-2.5 border-b border-rule2 px-4 text-start active:bg-well',
                  isNow ? 'bg-carbon-wash py-[15px]' : 'py-[11px]',
                  done && 'text-ink2',
                )}
                onClick={() => {
                  if (done || visit.arrivedAt !== null) go(`/client/${visit.id}`);
                  else void start(visit.id);
                }}
              >
                <span
                  className={cx(
                    'figure grid size-[30px] place-items-center rounded-full border-[1.5px] text-van',
                    done
                      ? 'border-ink2 bg-ink2 text-sheet'
                      : isNow
                        ? 'border-carbon bg-carbon text-sheet'
                        : 'border-ink3',
                  )}
                >
                  {done ? (sale || visit.outcome === 'COLLECTION_ONLY' ? '✓' : '–') : index + 1}
                </span>
                <span className="min-w-0">
                  <b className={cx('block leading-[1.3] font-semibold', isNow && 'text-[18px]')}>
                    {name(client.legalName, client.legalNameAr)}
                  </b>
                  <small className="block text-[13px] text-ink2">
                    <StopText
                      visit={visit}
                      client={client}
                      owed={day.accounts.get(client.id)?.owed}
                    />
                  </small>
                </span>
                {sale ? (
                  <Figure className="text-[16px]">
                    {formatCount(BigInt(D(visit.soldTtc).toFixed(0)))}
                  </Figure>
                ) : client.isBlocked && !done ? (
                  <Chip tone="bad">{t('tour.blocked')}</Chip>
                ) : !done && isLate(client) ? (
                  <Chip tone="warn">{t('tour.toCollect')}</Chip>
                ) : null}
              </button>
            </li>
          );
        })}
      </ol>
    </Screen>
  );
}

const Stat = ({ label, children }: { label: string; children: ReactNode }) => (
  <span>
    <Figure className="block text-van-count font-semibold">{children}</Figure>
    <small className="text-[13px] text-ink2">{label}</small>
  </span>
);

const isLate = (client: TourClient): boolean => {
  const today = algiersDate(new Date());
  return client.openItems.some((i) => i.dueDate !== null && i.dueDate < today);
};

function StopText({
  visit,
  client,
  owed = '0',
}: {
  visit: VisitRow;
  client: TourClient;
  owed?: string | undefined;
}) {
  const t = useT();
  if (visit.arrivedAt !== null && visit.leftAt === null) return t('tour.now');
  switch (visit.outcome) {
    case 'SALE':
      return t(D(visit.collected).gt(0) ? 'tour.paidCash' : 'tour.onCredit');
    case 'COLLECTION_ONLY':
      return t('tour.collectedOnly');
    case 'CLOSED_SHOP':
      return t('tour.closed');
    case 'SKIPPED':
      return t('tour.skipped');
    case 'NO_SALE':
      return t('tour.noSale', { reason: visit.reason ?? '' });
    case 'PENDING':
      return (
        (client.note && <bdi>{client.note}</bdi>) ??
        (D(owed).gt(0) ? (
          t('tour.owes', { amount: formatAmount(owed) })
        ) : (
          <bdi>{client.address}</bdi>
        ))
      );
  }
}

/** Any client the office sent, also those not on today's route. */
export function ClientsScreen() {
  const { van, day } = useVan();
  const t = useT();
  const name = useName();
  const [query, setQuery] = useState('');
  const { start } = useVisit();
  const { run } = useAct();
  const found = [...day.clients.values()]
    .filter((c) => matches(query, c.legalName, c.legalNameAr, c.code, c.phone, c.address))
    .slice(0, 60);
  return (
    <Screen title={t('tour.addClient')} back="/" banner={<LinkBanner />}>
      <SearchBox label={t('tour.findClient')} value={query} onChange={setQuery} />
      {found.length === 0 && <p className="p-4 text-ink2">{t('tour.noClient')}</p>}
      {found.map((client) => (
        <Row
          key={client.id}
          title={name(client.legalName, client.legalNameAr)}
          below={<bdi>{client.address}</bdi>}
          end={<Figure className="text-ink2">{client.code}</Figure>}
          onClick={() =>
            void run(
              () => addStop(van.engine, client.id),
              (id) => void start(id),
            )
          }
        />
      ))}
      <Link href="/" className="sr-only">
        {t('action.back')}
      </Link>
    </Screen>
  );
}

export function SearchBox({
  label,
  value,
  onChange,
  end,
}: {
  label: string;
  value: string;
  onChange: (typed: string) => void;
  end?: ReactNode;
}) {
  return (
    <div className="sticky top-0 z-10 flex gap-2.5 border-b border-rule bg-sheet px-4 py-3">
      <input
        type="search"
        aria-label={label}
        placeholder={label}
        value={value}
        autoComplete="off"
        className="h-12 min-w-0 flex-1 rounded-paper border-[1.5px] border-ink3 bg-sheet px-3 text-[16px] placeholder:text-ink3"
        onChange={(event) => {
          onChange(event.target.value);
        }}
      />
      {end}
    </div>
  );
}
