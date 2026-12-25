import {
  Amount,
  Box,
  Chip,
  Count,
  DateText,
  EmptyState,
  Figure,
  GoLink,
  Lanes,
  Line,
  NetPanel,
  Notice,
  PageHead,
  Segmented,
  Workspace,
  type Column,
} from '@zaki/ui';
import { api, type TourSummary } from '@zaki/contracts';
import { algiersDate } from '@zaki/i18n';
import { useMemo, useState } from 'react';
import { useRoute } from 'wouter';
import { useApi, useApiPages } from '../api.js';
import { sum } from '../decimal.js';
import { useSession } from '../session.js';
import { PagedTable } from '../shared/ledger.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { AnomalyBox } from './anomalies.js';
import { useT } from './messages.js';
import { Road, shiftDay, TODAY_PAGE, TourChip, useFollow, VanName } from './parts.js';
import { PlanDialog } from './plan.js';
import { TourSheet } from './tour.js';

export function Today() {
  const [, params] = useRoute(`${TODAY_PAGE}/:id`);
  return params ? <TourSheet key={params.id} id={params.id} /> : <Board />;
}

type When = 'yesterday' | 'today' | 'tomorrow' | 'week';
type Place = 'all' | 'depot' | 'road' | 'back' | 'done';
const PLACE: Record<TourSummary['status'], Exclude<Place, 'all'> | null> = {
  PLANNED: 'depot',
  LOADED: 'depot',
  OPEN: 'road',
  RETURNED: 'back',
  RECONCILED: 'done',
  CANCELLED: null,
};

const periodOf = (when: When, today: string) => {
  if (when === 'week') return { from: shiftDay(today, -7), to: today };
  const date = shiftDay(today, { yesterday: -1, today: 0, tomorrow: 1 }[when]);
  return { from: date, to: date };
};

/** Where every van is, what it has sold, and what waits for somebody at the office. */
function Board() {
  const t = useT();
  const { can } = useSession();
  const today = algiersDate(new Date());
  const [when, setWhen] = useState<When>('today');
  const [place, setPlace] = useState<Place>('all');
  const [planning, setPlanning] = useState(false);
  useFollow();
  const list = useApiPages(api.vanTours.list, { query: { ...periodOf(when, today), limit: 200 } });
  const tours = useMemo(() => list.items ?? [], [list.items]);
  const inPlace = (key: Place) =>
    key === 'all' ? tours : tours.filter((tour) => PLACE[tour.status] === key);
  const visits = {
    done: tours.reduce((total, tour) => total + tour.visitsDone, 0),
    planned: tours.reduce((total, tour) => total + tour.visitsPlanned, 0),
  };
  return (
    <>
      <Workspace
        aside={
          <>
            <Forgotten today={today} />
            <AnomalyBox />
            {tours.length > 0 && (
              <>
                <Box title={t('board.figures')}>
                  <Line label={t('visits.title')}>
                    <Count value={visits.done} /> / <Count value={visits.planned} />
                  </Line>
                  <Line label={t('tour.sold')}>
                    <Amount value={sum(tours.map(({ soldTtc }) => soldTtc))} />
                  </Line>
                </Box>
                <NetPanel label={t('tour.collected')} below={t('board.collectedHint')}>
                  <Amount value={sum(tours.map(({ collected }) => collected))} />
                </NetPanel>
              </>
            )}
          </>
        }
      >
        <div className="px-5 pt-5 pb-4">
          <PageHead
            title={t('page.tours.today')}
            action={
              <Segmented<When>
                label={t('field.date')}
                value={when}
                options={(['yesterday', 'today', 'tomorrow', 'week'] as const).map((value) => ({
                  value,
                  label: t(`when.${value}`),
                }))}
                onChange={(value) => {
                  setWhen(value);
                  setPlace('all');
                }}
              />
            }
          />
        </div>
        <Lanes<Place>
          label={t('list.state')}
          value={place}
          onChange={setPlace}
          lanes={(['all', 'depot', 'road', 'back', 'done'] as const).map((key) => ({
            key,
            label: t(`place.${key}`),
            amount: <Count value={inPlace(key).length} />,
          }))}
        />
        <div className="px-5 pt-2 pb-6">
          <PagedTable
            pages={{ ...list, items: list.items && inPlace(place) }}
            label={t('page.tours.today')}
            columns={useTourColumns(when === 'week')}
            rowKey={(row) => row.id}
            rowHref={(row) => `${TODAY_PAGE}/${row.id}`}
            empty={
              <div className="pt-4">
                <EmptyState title={t(place === 'all' ? 'board.none' : 'board.nonePlace')}>
                  {place === 'all' && t('board.noneHint')}
                </EmptyState>
              </div>
            }
          />
        </div>
      </Workspace>
      {can(api.vanTours.create) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            setPlanning(true);
          }}
        >
          {t('plan.new')}
        </PrimaryAction>
      )}
      {planning && (
        <PlanDialog
          date={when === 'tomorrow' ? shiftDay(today, 1) : today}
          onClose={() => {
            setPlanning(false);
          }}
        />
      )}
    </>
  );
}

function useTourColumns(withDate: boolean): Column<TourSummary>[] {
  const t = useT();
  return [
    {
      key: 'van',
      header: t('van.title'),
      share: 1.5,
      cell: (row) => <VanName van={row.vehicle} />,
    },
    {
      key: 'driver',
      header: t('tour.driver'),
      share: 1.6,
      cell: (row) => (
        <>
          <span className="block truncate font-medium">
            <bdi>{row.driver.fullName}</bdi>
          </span>
          <span className="block truncate text-label text-ink2">
            {row.route ? <bdi>{row.route.name}</bdi> : t('tour.noRoute')}
          </span>
        </>
      ),
    },
    {
      key: 'visits',
      header: t('visits.title'),
      share: 1.9,
      cell: (row) =>
        row.visitsPlanned > 0 && (
          <>
            <Road stops={{ done: row.visitsDone, planned: row.visitsPlanned }} />
            <span className="mt-1 block text-label text-ink2">
              <Figure>
                {row.visitsDone} / {row.visitsPlanned}
              </Figure>
            </span>
          </>
        ),
    },
    {
      key: 'sold',
      header: t('tour.sold'),
      share: 1.3,
      figure: true,
      cell: (row) => <Amount value={row.soldTtc} />,
    },
    {
      key: 'collected',
      header: t('tour.collected'),
      share: 1.3,
      figure: true,
      cell: (row) => <Amount value={row.collected} />,
    },
    {
      key: 'state',
      header: t('list.state'),
      share: 2.1,
      cell: (row) => (
        <span className="flex flex-wrap gap-1">
          <TourChip status={row.status} />
          {row.openAnomalies > 0 && (
            <Chip tone="bad">{t('tour.anomalies', { count: row.openAnomalies })}</Chip>
          )}
          {withDate && (
            <span className="block w-full text-label text-ink2">
              <DateText value={row.tourDate} />
            </span>
          )}
        </span>
      ),
    },
  ];
}

const FINISHED = new Set<TourSummary['status']>(['RECONCILED', 'CANCELLED', 'PLANNED']);

/** A van of an earlier day that still holds goods or money. */
function Forgotten({ today }: { today: string }) {
  const t = useT();
  const list = useApi(api.vanTours.list, {
    query: { from: shiftDay(today, -30), to: shiftDay(today, -1), limit: 200 },
  });
  const late = list.data?.items.filter(({ status }) => !FINISHED.has(status)) ?? [];
  if (late.length === 0) return null;
  return (
    <Notice tone="warn" title={t('late.title', { count: late.length })}>
      <ul>
        {late.map((tour) => (
          <li key={tour.id} className="flex flex-wrap items-baseline gap-x-2">
            <GoLink href={`${TODAY_PAGE}/${tour.id}`}>
              <Figure>{tour.vehicle.plate}</Figure>
            </GoLink>
            <DateText value={tour.tourDate} />
          </li>
        ))}
      </ul>
    </Notice>
  );
}
