import {
  Amount,
  Box,
  Button,
  Chip,
  cx,
  DateText,
  EmptyState,
  ErrorNotice,
  Figure,
  GoLink,
  InstantText,
  Line,
  LoadingLine,
  NetPanel,
  Notice,
  SelectField,
  useShortcuts,
  useToast,
  Workspace,
  type Column,
  DataTable,
} from '@zaki/ui';
import { api, type TourDetail, type TourStatus } from '@zaki/contracts';
import { formatInstant } from '@zaki/i18n';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import { isPositive, isZero } from '../decimal.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { AnomalyBox } from './anomalies.js';
import { useT } from './messages.js';
import {
  CHECKS,
  LOADINGS,
  MOVED,
  OUTCOME_FILL,
  Road,
  TODAY_PAGE,
  TourChip,
  useFollow,
  VANS,
  VanName,
} from './parts.js';
import { PlanDialog } from './plan.js';
import { ReadinessNotice, useReadiness } from './readiness.js';

/** Cashboxes of the office: the ones that ride in the vans are of another kind. */
export function useOfficeCashboxes() {
  const { can } = useSession();
  const accounts = useApi(
    api.treasuryAccounts.list,
    { query: { kind: 'CASHBOX' } },
    { enabled: can(api.treasuryAccounts.list) },
  );
  return accounts.data?.items.filter((item) => item.kind === 'CASHBOX' && !item.archived) ?? [];
}

/** Nothing more will come from this phone: the office counts the van itself. */
export const isPhoneLost = (tour: Pick<TourDetail, 'status' | 'device'>) =>
  tour.status === 'OPEN' && tour.device?.status === 'RETIRED';

/** One day of one van, from the plan to the check at the depot. */
export function TourSheet({ id }: { id: string }) {
  const query = useApi(api.vanTours.get, { params: { id } });
  useFollow();
  if (query.data) return <Sheet tour={query.data} />;
  return (
    <div className="flex-1 bg-sheet">
      <LoadingLine active={query.isFetching} />
      {query.error && <ErrorNotice className="m-5" error={query.error} />}
    </div>
  );
}

function BeforeLeaving({ tour }: { tour: TourDetail }) {
  return <ReadinessNotice className="mt-4" readiness={useReadiness(tour.route?.id)} />;
}

function Sheet({ tour }: { tour: TourDetail }) {
  const t = useT();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [open, setOpen] = useState<'edit' | 'cancel' | null>(null);
  const { status } = tour;
  const close = () => {
    setOpen(null);
  };
  useShortcuts([
    {
      combo: 'Escape',
      label: t('action.close'),
      run: () => {
        navigate(TODAY_PAGE);
      },
    },
  ]);
  const mayLoad = status === 'PLANNED' && can(api.vanTours.load);
  const mayCheck = (status === 'RETURNED' || isPhoneLost(tour)) && can(api.vanTours.reconcile);
  const mayCancel = (status === 'PLANNED' || status === 'LOADED') && can(api.vanTours.cancel);
  const check = tour.reconciliation;
  return (
    <>
      <Workspace
        aside={
          <>
            <MoneyBox tour={tour} />
            <PhoneBox device={tour.device} />
            <AnomalyBox tourId={tour.id} />
            {check?.status === 'VALIDATED' ? (
              <NetPanel
                label={t('check.cashGap')}
                tone={isZero(check.cash.difference) || check.comment === null ? 'even' : 'gap'}
                below={<GoLink href={`${CHECKS}/${tour.id}`}>{t('check.open')}</GoLink>}
              >
                <Amount value={check.cash.difference} />
              </NetPanel>
            ) : (
              <NetPanel label={t('tour.collected')}>
                <Amount value={tour.collected} />
              </NetPanel>
            )}
          </>
        }
      >
        <div className="px-5 pt-5 pb-4">
          <div className="flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
            <div className="min-w-0">
              <h1 className="text-title">
                <Figure>{tour.vehicle.plate}</Figure>
              </h1>
              <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-ink2">
                <TourChip status={status} />
                <Figure>{tour.number}</Figure>
                <DateText value={tour.tourDate} />
                <bdi className="font-medium text-ink">{tour.driver.fullName}</bdi>
                {tour.route && <bdi>{tour.route.name}</bdi>}
              </p>
            </div>
            <div className="flex flex-wrap gap-4">
              {status === 'PLANNED' && can(api.vanTours.update) && (
                <Button
                  variant="quiet"
                  onClick={() => {
                    setOpen('edit');
                  }}
                >
                  {t('action.edit')}
                </Button>
              )}
              {mayCancel && (
                <Button
                  variant="quiet"
                  onClick={() => {
                    setOpen('cancel');
                  }}
                >
                  {t('tour.cancel')}
                </Button>
              )}
            </div>
          </div>
          {status !== 'CANCELLED' && <Steps tour={tour} />}
          {(status === 'PLANNED' || status === 'LOADED') && <BeforeLeaving tour={tour} />}
          {status === 'LOADED' && tour.device?.status === 'RETIRED' && (
            <Notice
              tone="bad"
              className="mt-4"
              title={t('tour.needsPhone')}
              action={can(api.vehicles.invite) && <GoLink href={VANS}>{t('phone.pair')}</GoLink>}
            >
              {t('tour.needsPhoneHint')}
            </Notice>
          )}
          {isPhoneLost(tour) && <p className="mt-3 text-stamp">{t('tour.phoneLost')}</p>}
        </div>
        <Visits tour={tour} />
        {tour.loading && <LoadBrief tour={tour} />}
      </Workspace>
      {mayLoad && (
        <PrimaryAction
          onRun={() => {
            navigate(`${LOADINGS}/${tour.id}`);
          }}
        >
          {t('load.start')}
        </PrimaryAction>
      )}
      {mayCheck && (
        <PrimaryAction
          onRun={() => {
            navigate(`${CHECKS}/${tour.id}`);
          }}
        >
          {t('check.start')}
        </PrimaryAction>
      )}
      {open === 'edit' && <PlanDialog date={tour.tourDate} tour={tour} onClose={close} />}
      {open === 'cancel' && <CancelDialog tour={tour} onClose={close} />}
    </>
  );
}

const STEPS = ['PLANNED', 'LOADED', 'OPEN', 'RETURNED', 'RECONCILED'] as const;

/** The day in five steps, the hours under the ones that have happened. */
function Steps({ tour }: { tour: TourDetail }) {
  const t = useT();
  const reached = (STEPS as readonly TourStatus[]).indexOf(tour.status);
  const hours: Partial<Record<TourStatus, string | null>> = {
    OPEN: tour.startedAt,
    RETURNED: tour.returnedAt,
    RECONCILED: tour.reconciliation?.validatedAt ?? null,
  };
  return (
    <ol className="mt-5 grid grid-cols-5" aria-label={t('tour.steps')}>
      {STEPS.map((step, index) => {
        const done = index <= reached;
        const hour = hours[step];
        return (
          <li key={step} aria-current={index === reached ? 'step' : undefined}>
            <span className="flex items-center">
              <span
                className={cx(
                  'size-3.5 shrink-0 rounded-full border-2',
                  done ? 'border-ink bg-ink' : 'border-ink3 bg-sheet',
                )}
              />
              {index < STEPS.length - 1 && (
                <span className={cx('h-0.5 flex-1', index < reached ? 'bg-ink' : 'bg-rule')} />
              )}
            </span>
            <span
              className={cx(
                'mt-1.5 block pe-2 text-[13px]',
                index === reached ? 'font-semibold' : 'text-ink2',
              )}
            >
              {t(`step.${step}`)}
              {hour && (
                <span className="block text-label font-normal text-ink2">
                  <InstantText value={hour} />
                </span>
              )}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

type Visit = TourDetail['visits'][number];
const clock = (instant: string) => formatInstant(instant).slice(-5);

function Visits({ tour }: { tour: TourDetail }) {
  const t = useT();
  const isCancelled = tour.status === 'CANCELLED';
  const columns: Column<Visit>[] = [
    {
      key: 'client',
      header: t('visit.client'),
      share: 2.6,
      cell: (row) => (
        <span className="flex min-w-0 items-baseline gap-2.5">
          <Figure className="w-5 shrink-0 text-ink3">{row.position}</Figure>
          <span className="truncate">
            <bdi>{row.client.name}</bdi>
          </span>
        </span>
      ),
    },
    {
      key: 'outcome',
      header: t('visit.outcome'),
      share: 1.8,
      cell: (row) => (
        <span className="flex items-start gap-2">
          <span className={cx('mt-[5px] size-2.5 shrink-0', OUTCOME_FILL[row.outcome])} />
          <span className={cx(row.outcome === 'PENDING' && 'text-ink2')}>
            {t(`visit.${row.outcome}`)}
            {row.reason && (
              <span className="block text-label text-ink2">
                <bdi>{row.reason}</bdi>
              </span>
            )}
          </span>
        </span>
      ),
    },
    {
      key: 'time',
      header: t('visit.time'),
      share: 1.2,
      cell: (row) =>
        row.arrivedAt && (
          <Figure>
            {clock(row.arrivedAt)}
            {row.leftAt && ` – ${clock(row.leftAt)}`}
          </Figure>
        ),
    },
    {
      key: 'gps',
      header: t('visit.gps'),
      share: 1.6,
      cell: (row) =>
        row.gps ? (
          <span className="text-ink2">
            <Figure>
              {Number(row.gps.latitude).toFixed(4)}, {Number(row.gps.longitude).toFixed(4)}
            </Figure>
            {row.gps.accuracyM !== null && (
              <span className="block text-label">
                <Figure>± {row.gps.accuracyM} m</Figure>
              </span>
            )}
          </span>
        ) : (
          row.arrivedAt && <span className="text-ink3">{t('visit.noGps')}</span>
        ),
    },
  ];
  return (
    <section className="border-t border-ink px-5 pt-4 pb-5">
      <div className="mb-3 flex items-baseline justify-between gap-4">
        <h2 className="text-name">{t('visits.title')}</h2>
        <Figure className="text-name">
          {tour.visitsDone} / {tour.visitsPlanned}
        </Figure>
      </div>
      {tour.visits.length === 0 ? (
        <EmptyState title={t(isCancelled ? 'visits.cancelled' : 'visits.none')}>
          {t(
            isCancelled
              ? 'visits.cancelledHint'
              : tour.route
                ? 'visits.emptyRoute'
                : 'visits.noneHint',
          )}
        </EmptyState>
      ) : (
        <>
          <Road tall stops={tour.visits.map(({ outcome }) => outcome)} />
          <div className="mt-3">
            <DataTable
              label={t('visits.title')}
              columns={columns}
              rows={tour.visits}
              rowKey={(row) => row.id}
              empty={null}
              minWidth={640}
            />
          </div>
        </>
      )}
    </section>
  );
}

function LoadBrief({ tour }: { tour: TourDetail }) {
  const t = useT();
  const name = useNames();
  const { loading } = tour;
  if (!loading) return null;
  return (
    <section className="border-t border-ink px-5 pt-4 pb-6">
      <div className="mb-2 flex items-baseline justify-between gap-4">
        <h2 className="text-name">{t('load.title')}</h2>
        <GoLink href={`${LOADINGS}/${tour.id}`}>
          <Figure>{loading.number}</Figure>
        </GoLink>
      </div>
      <p className="max-w-[90ch] text-ink2">
        {loading.lines.slice(0, 6).map((line, index) => (
          <span key={`${line.productId} ${line.lotNumber ?? ''} ${line.packagingId}`}>
            {index > 0 && t('list.comma')}
            <bdi>{name(line.nameFr, line.nameAr)}</bdi>
          </span>
        ))}
        {loading.lines.length > 6 && ` ${t('load.more', { count: loading.lines.length - 6 })}`}
      </p>
    </section>
  );
}

function MoneyBox({ tour }: { tour: TourDetail }) {
  const t = useT();
  const { start, end } = tour.odometer;
  return (
    <Box title={t('tour.money')}>
      <Line label={t('tour.float')}>
        <Amount value={tour.openingCash} />
      </Line>
      <Line label={t('tour.sold')}>
        <Amount value={tour.soldTtc} />
      </Line>
      <Line label={t('tour.collected')}>
        <Amount value={tour.collected} />
      </Line>
      {start !== null && end !== null && end >= start && (
        <Line label={t('tour.distance')}>
          <Figure>{end - start} km</Figure>
        </Line>
      )}
    </Box>
  );
}

const PHONE_TONES = {
  PENDING: 'mute',
  ACTIVE: 'ok',
  QUARANTINED: 'bad',
  RETIRED: 'mute',
} as const;

export function PhoneState({ device }: { device: TourDetail['device'] }) {
  const t = useT();
  if (!device) return <span className="text-ink2">{t('phone.none')}</span>;
  return (
    <>
      <Chip tone={PHONE_TONES[device.status]}>{t(`phone.${device.status}`)}</Chip>
      {device.lastSyncAt && (
        <span className="mt-1 block text-label text-ink2">
          {t('phone.lastSync')} <InstantText value={device.lastSyncAt} />
        </span>
      )}
      {device.quarantine && (
        <span className="mt-1 block text-label text-stamp">{t('phone.stoppedHint')}</span>
      )}
    </>
  );
}

function PhoneBox({ device }: { device: TourDetail['device'] }) {
  const t = useT();
  return (
    <Box title={t('phone.title')} action={device && <Figure>{device.code}</Figure>}>
      <PhoneState device={device} />
    </Box>
  );
}

/** Goods and float go back where they came from. */
function CancelDialog({ tour, onClose }: { tour: TourDetail; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const name = useNames();
  const cashboxes = useOfficeCashboxes();
  const hasFloat = isPositive(tour.openingCash);
  const [chosen, setChosen] = useState('');
  const cashboxId = chosen || (cashboxes[0]?.id ?? '');
  const cancel = useAction(api.vanTours.cancel, {
    refresh: MOVED,
    onDone: () => {
      toast(t('tour.cancelled'));
      onClose();
    },
  });
  return (
    <ConfirmDialog
      danger
      title={t('tour.cancel')}
      confirm={t('tour.cancel')}
      error={cancel.error}
      busy={cancel.isPending}
      onClose={onClose}
      onConfirm={() => {
        cancel.mutate({
          params: { id: tour.id },
          body: { version: tour.version, toCashboxId: hasFloat ? cashboxId : null },
        });
      }}
    >
      <VanName van={tour.vehicle} />
      <p>{t(tour.status === 'LOADED' ? 'tour.cancelLoaded' : 'tour.cancelPlanned')}</p>
      {hasFloat && (
        <SelectField
          label={t('tour.floatBack')}
          value={cashboxId}
          options={cashboxes.map((box) => ({ value: box.id, label: name(box.name, box.nameAr) }))}
          onChange={setChosen}
        />
      )}
    </ConfirmDialog>
  );
}
