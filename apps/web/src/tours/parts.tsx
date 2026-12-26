import { Chip, cx, Figure, type Tone } from '@zaki/ui';
import { api, type TourDetail, type TourStatus } from '@zaki/contracts';
import { keyOf } from '@zaki/ui/data';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useT } from './messages.js';

export const TODAY_PAGE = '/tours/today';
export const LOADINGS = '/tours/loadings';
export const CHECKS = '/tours/reconciliations';
export const VANS = '/tours/vans';

/** What changes when goods or cash go on or off a van. */
export const MOVED = [
  api.vanTours.list,
  api.vanTours.get,
  api.vehicles.list,
  api.vanAnomalies.list,
  api.stock.levels,
  api.products.search,
  api.treasuryAccounts.list,
];

const TONES: Record<TourStatus, Tone> = {
  PLANNED: 'mute',
  LOADED: 'sel',
  OPEN: 'sel',
  RETURNED: 'warn',
  RECONCILED: 'ok',
  CANCELLED: 'mute',
};
export function TourChip({ status }: { status: TourStatus }) {
  const t = useT();
  return <Chip tone={TONES[status]}>{t(`tour.${status}`)}</Chip>;
}

export function VanName({ van }: { van: { plate: string; label: string | null } }) {
  return (
    <span className="block min-w-0">
      <Figure className="font-semibold whitespace-nowrap">{van.plate}</Figure>
      {van.label && (
        <span className="block truncate text-label text-ink2">
          <bdi>{van.label}</bdi>
        </span>
      )}
    </span>
  );
}

type Outcome = TourDetail['visits'][number]['outcome'];
export const OUTCOME_FILL: Record<Outcome, string> = {
  SALE: 'bg-ok',
  COLLECTION_ONLY: 'bg-carbon',
  NO_SALE: 'bg-ink3',
  CLOSED_SHOP: 'bg-warn',
  SKIPPED: 'bg-stamp',
  PENDING: 'bg-rule',
};

/** The day as the driver sees it: one mark per client, filled when they have been there. */
export function Road({
  stops,
  tall = false,
}: {
  stops: readonly Outcome[] | { readonly done: number; readonly planned: number };
  tall?: boolean;
}) {
  const t = useT();
  const marks: readonly string[] =
    'planned' in stops
      ? Array.from({ length: stops.planned }, (_mark, index) =>
          index < stops.done ? 'bg-ink' : 'bg-rule',
        )
      : stops.map((outcome) => OUTCOME_FILL[outcome]);
  const done =
    'planned' in stops
      ? stops.done
      : stops.filter((o) => o !== 'PENDING' && o !== 'SKIPPED').length;
  if (marks.length === 0) return null;
  return (
    <div
      role="img"
      aria-label={t('visits.of', { count: done, planned: marks.length })}
      className={cx(
        'flex w-full',
        marks.length > 40 ? 'gap-px' : 'gap-[3px]',
        tall ? 'h-4' : 'h-2',
      )}
    >
      {marks.map((fill, index) => (
        <span key={index} className={cx('min-w-0 flex-1', !tall && 'max-w-6', fill)} />
      ))}
    </div>
  );
}

export function shiftDay(date: string, days: number): string {
  const moved = new Date(`${date}T00:00:00Z`);
  moved.setUTCDate(moved.getUTCDate() + days);
  return moved.toISOString().slice(0, 10);
}

const EVERY = 60_000;
/** The vans send through the day: what is on screen follows them. */
export function useFollow() {
  const client = useQueryClient();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      for (const endpoint of [api.vanTours.list, api.vanTours.get, api.vanAnomalies.list])
        void client.invalidateQueries({ queryKey: keyOf(endpoint) });
    }, EVERY);
    return () => {
      clearInterval(timer);
    };
  }, [client]);
}
