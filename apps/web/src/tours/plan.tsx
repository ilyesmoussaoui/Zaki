import {
  Button,
  DateField,
  Dialog,
  ErrorNotice,
  SelectField,
  useFormCheck,
  useServerFieldErrors,
} from '@zaki/ui';
import { api, type TourDetail } from '@zaki/contracts';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import { useT } from './messages.js';
import { TODAY_PAGE } from './parts.js';
import { ReadinessNotice, useReadiness } from './readiness.js';

/** Which van goes out, with whom, where and when. Also changes a tour that is only planned. */
export function PlanDialog({
  date: firstDate,
  tour,
  onClose,
}: {
  date: string;
  tour?: TourDetail;
  onClose: () => void;
}) {
  const t = useT();
  const [, navigate] = useLocation();
  const vans = useApi(api.vehicles.list, {});
  const drivers = useApi(api.vanDrivers.list, {});
  const routes = useApi(api.deliveryRoutes.list, {});
  const [vehicleId, setVehicleId] = useState(tour?.vehicle.id ?? '');
  const [chosenDriver, setDriverId] = useState<string | null>(tour?.driver.id ?? null);
  const [routeId, setRouteId] = useState(tour?.route?.id ?? '');
  const [date, setDate] = useState(tour?.tourDate ?? firstDate);
  const readiness = useReadiness(routeId || undefined);
  const free = vans.data?.items.filter((van) => !van.isArchived) ?? [];
  const van = free.find(({ id }) => id === vehicleId);
  const driverId = chosenDriver ?? van?.defaultDriver?.id ?? '';
  const driver = drivers.data?.items.find(({ id }) => id === driverId);
  const weekday = /^\d{4}-\d{2}-\d{2}$/.test(date)
    ? new Date(`${date}T00:00:00Z`).getUTCDay() || 7
    : 0;
  const open = routes.data?.items.filter((route) => !route.isArchived) ?? [];
  const ofTheDay = open.filter(({ weekdays }) => weekdays.includes(weekday));
  const others = open.filter(({ weekdays }) => !weekdays.includes(weekday));

  const content = { driverId, routeId: routeId || null, tourDate: date };
  const createForm = useFormCheck(api.vanTours.create.body, { ...content, vehicleId });
  const updateForm = useFormCheck(api.vanTours.update.body, {
    ...content,
    version: tour?.version ?? 1,
  });
  const refresh = [api.vanTours.list, api.vanTours.get, api.vehicles.list];
  const create = useAction(api.vanTours.create, {
    refresh,
    onDone: (created) => {
      navigate(`${TODAY_PAGE}/${created.id}`);
    },
  });
  const update = useAction(api.vanTours.update, { refresh, onDone: onClose });
  const failure = create.error ?? update.error;
  const errors = { ...useServerFieldErrors(failure), ...(tour ? updateForm : createForm).errors };
  return (
    <Dialog
      title={t(tour ? 'plan.edit' : 'plan.new')}
      onClose={onClose}
      onSubmit={() => {
        if (tour) {
          const body = updateForm.check();
          if (body) update.mutate({ params: { id: tour.id }, body });
        } else {
          const body = createForm.check();
          if (body) create.mutate({ body });
        }
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={create.isPending || update.isPending}>
            {t(tour ? 'action.save' : 'plan.create')}
          </Button>
        </>
      }
    >
      {failure && <ErrorNotice error={failure} />}
      {!tour && (
        <SelectField
          label={t('van.title')}
          placeholder={t('field.choose')}
          value={vehicleId}
          error={errors.vehicleId}
          warning={van && !van.device ? t('plan.noPhone') : undefined}
          options={free.map((item) => ({
            value: item.id,
            label: [item.plate, item.label].filter(Boolean).join(', '),
          }))}
          onChange={(value) => {
            setVehicleId(value);
            setDriverId(null);
          }}
        />
      )}
      <SelectField
        label={t('tour.driver')}
        placeholder={t('field.choose')}
        value={driverId}
        error={errors.driverId}
        warning={driver && !driver.hasUser ? t('plan.noAccount') : undefined}
        options={
          drivers.data?.items.map((item) => ({ value: item.id, label: item.fullName })) ?? []
        }
        onChange={setDriverId}
      />
      <DateField label={t('field.date')} value={date} error={errors.tourDate} onChange={setDate} />
      <SelectField
        label={t('route.title')}
        value={routeId || 'none'}
        hint={t('plan.routeHint')}
        options={[
          { value: 'none', label: t('tour.noRoute') },
          ...ofTheDay.map((route) => ({
            value: route.id,
            label: t('plan.routeToday', { route: route.name, count: route.stopCount }),
          })),
          ...others.map((route) => ({
            value: route.id,
            label: t('plan.route', { route: route.name, count: route.stopCount }),
          })),
        ]}
        onChange={(value) => {
          setRouteId(value === 'none' ? '' : value);
        }}
      />
      <ReadinessNotice readiness={readiness} />
    </Dialog>
  );
}
