import {
  AmountField,
  Button,
  Chip,
  DataTable,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  GoLink,
  InstantText,
  Quantity,
  Segmented,
  SelectField,
  TextField,
  useFormCheck,
  useServerFieldErrors,
  useToast,
  type Column,
} from '@zaki/ui';
import { api, type ResponseOf, type Vehicle } from '@zaki/contracts';
import { useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { useAction, useApi } from '../api.js';
import { typing } from '../decimal.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { LedgerPage } from '../shared/ledger.js';
import { ReasonDialog } from '../shared/reason-dialog.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import { TODAY_PAGE, TourChip, VanName, VANS } from './parts.js';
import { RouteList, ROUTES, RouteSheet } from './routes.js';
import { PhoneState } from './tour.js';

export function Vans() {
  const [, params] = useRoute(`${ROUTES}/:id`);
  const [isRoutes] = useRoute(ROUTES);
  if (params) return <RouteSheet key={params.id} id={params.id} />;
  return isRoutes ? <RouteList tabs={<Tabs value="routes" />} /> : <VanList />;
}

function Tabs({ value }: { value: 'vans' | 'routes' }) {
  const t = useT();
  const [, navigate] = useLocation();
  return (
    <Segmented<'vans' | 'routes'>
      label={t('page.tours.vans')}
      value={value}
      options={[
        { value: 'vans', label: t('van.plural') },
        { value: 'routes', label: t('route.plural') },
      ]}
      onChange={(chosen) => {
        navigate(chosen === 'vans' ? VANS : ROUTES);
      }}
    />
  );
}

type Open = { van: Vehicle; what: 'edit' | 'phone' | 'archive' };

function VanList() {
  const t = useT();
  const toast = useToast();
  const { can } = useSession();
  const [open, setOpen] = useState<Open | 'new' | null>(null);
  const list = useApi(api.vehicles.list, {});
  const close = () => {
    setOpen(null);
  };
  const archive = useAction(api.vehicles.archive, {
    refresh: [api.vehicles.list],
    onDone: (van) => {
      toast(t('van.archived', { plate: van.plate }));
      close();
    },
  });
  const columns: Column<Vehicle>[] = [
    {
      key: 'van',
      header: t('van.title'),
      share: 1.6,
      cell: (row) => <VanName van={row} />,
    },
    {
      key: 'driver',
      header: t('van.driver'),
      share: 1.4,
      cell: (row) =>
        row.defaultDriver ? (
          <bdi>{row.defaultDriver.fullName}</bdi>
        ) : (
          <span className="text-ink3">{t('van.noDriver')}</span>
        ),
    },
    {
      key: 'capacity',
      header: t('van.capacity'),
      share: 0.9,
      figure: true,
      cell: (row) =>
        row.capacityKg && (
          <>
            <Quantity value={row.capacityKg} /> kg
          </>
        ),
    },
    {
      key: 'phone',
      header: t('phone.title'),
      share: 1.9,
      cell: (row) => (
        <div className="py-1">
          <PhoneState device={row.device} />
        </div>
      ),
    },
    {
      key: 'tour',
      header: t('van.now'),
      share: 2.3,
      cell: (row) =>
        row.isArchived ? (
          <Chip>{t('van.isArchived')}</Chip>
        ) : row.currentTour ? (
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1 py-1">
            <GoLink href={`${TODAY_PAGE}/${row.currentTour.id}`}>
              <Figure>{row.currentTour.number}</Figure>
            </GoLink>
            <TourChip status={row.currentTour.status} />
          </span>
        ) : (
          <span className="text-ink2">{t('van.atDepot')}</span>
        ),
    },
    {
      key: 'actions',
      header: '',
      share: 2.9,
      pinned: true,
      cell: (row) =>
        !row.isArchived && (
          <span className="flex flex-wrap justify-end gap-x-4">
            {can(api.vehicles.invite) && (
              <Button
                variant="quiet"
                onClick={() => {
                  setOpen({ van: row, what: 'phone' });
                }}
              >
                {t('phone.title')}
              </Button>
            )}
            {can(api.vehicles.update) && (
              <Button
                variant="quiet"
                onClick={() => {
                  setOpen({ van: row, what: 'edit' });
                }}
              >
                {t('action.edit')}
              </Button>
            )}
            {can(api.vehicles.archive) && !row.currentTour && !row.device && (
              <Button
                variant="quiet"
                onClick={() => {
                  setOpen({ van: row, what: 'archive' });
                }}
              >
                {t('van.archive')}
              </Button>
            )}
          </span>
        ),
    },
  ];
  // The dialog follows the van it was opened for as its phone changes.
  const current =
    open && open !== 'new'
      ? (list.data?.items.find(({ id }) => id === open.van.id) ?? open.van)
      : null;
  return (
    <LedgerPage title={t('page.tours.vans')} filters={<Tabs value="vans" />}>
      {list.error ? (
        <ErrorNotice error={list.error} />
      ) : (
        <DataTable
          label={t('van.plural')}
          columns={columns}
          rows={list.data?.items}
          rowKey={(row) => row.id}
          loading={list.isFetching}
          minWidth={900}
          empty={<EmptyState title={t('van.none')}>{t('van.noneHint')}</EmptyState>}
        />
      )}
      {can(api.vehicles.create) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            setOpen('new');
          }}
        >
          {t('van.new')}
        </PrimaryAction>
      )}
      {open === 'new' && <VanDialog van={null} onClose={close} />}
      {open && open !== 'new' && current && (
        <>
          {open.what === 'edit' && <VanDialog van={current} onClose={close} />}
          {open.what === 'phone' && <PhoneDialog van={current} onClose={close} />}
          {open.what === 'archive' && (
            <ConfirmDialog
              danger
              title={t('van.archive')}
              confirm={t('van.archive')}
              error={archive.error}
              busy={archive.isPending}
              onConfirm={() => {
                archive.mutate({ params: { id: current.id }, body: { version: current.version } });
              }}
              onClose={close}
            >
              <VanName van={current} />
              <p>{t('van.archiveText')}</p>
            </ConfirmDialog>
          )}
        </>
      )}
    </LedgerPage>
  );
}

function VanDialog({ van, onClose }: { van: Vehicle | null; onClose: () => void }) {
  const t = useT();
  const drivers = useApi(api.vanDrivers.list, {});
  const [plate, setPlate] = useState(van?.plate ?? '');
  const [label, setLabel] = useState(van?.label ?? '');
  const [typedCapacity, setTypedCapacity] = useState(typing(van?.capacityKg));
  const [capacityKg, setCapacity] = useState<string | null>(van?.capacityKg ?? null);
  const [driverId, setDriverId] = useState(van?.defaultDriver?.id ?? '');
  const content = {
    plate,
    label: label.trim() || null,
    capacityKg: typedCapacity.trim() === '' ? null : (capacityKg ?? typedCapacity),
    defaultDriverId: driverId || null,
  };
  const createForm = useFormCheck(api.vehicles.create.body, content);
  const updateForm = useFormCheck(api.vehicles.update.body, {
    ...content,
    version: van?.version ?? 1,
  });
  const refresh = [api.vehicles.list, api.warehouses.list, api.treasuryAccounts.list];
  const create = useAction(api.vehicles.create, { refresh, onDone: onClose });
  const update = useAction(api.vehicles.update, { refresh, onDone: onClose });
  const failure = create.error ?? update.error;
  const errors = { ...useServerFieldErrors(failure), ...(van ? updateForm : createForm).errors };
  return (
    <Dialog
      title={van ? <Figure>{van.plate}</Figure> : t('van.new')}
      onClose={onClose}
      onSubmit={() => {
        if (van) {
          const body = updateForm.check();
          if (body) update.mutate({ params: { id: van.id }, body });
        } else {
          const body = createForm.check();
          if (body) create.mutate({ body });
        }
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={create.isPending || update.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {failure && <ErrorNotice error={failure} />}
      <div className="grid grid-cols-2 gap-4">
        <TextField
          autoFocus
          code
          label={t('van.plate')}
          hint={t('van.plateHint')}
          value={plate}
          error={errors.plate}
          onChange={(event) => {
            setPlate(event.target.value);
          }}
        />
        <AmountField
          label={t('van.capacityKg')}
          optional
          value={typedCapacity}
          error={errors.capacityKg}
          onChange={(typed, wire) => {
            setTypedCapacity(typed);
            setCapacity(wire);
          }}
        />
      </div>
      <TextField
        label={t('van.label')}
        optional
        hint={t('van.labelHint')}
        value={label}
        error={errors.label}
        onChange={(event) => {
          setLabel(event.target.value);
        }}
      />
      <SelectField
        label={t('van.driver')}
        hint={t('van.driverHint')}
        value={driverId || 'none'}
        error={errors.defaultDriverId}
        options={[
          { value: 'none', label: t('van.noDriver') },
          ...(drivers.data?.items.map((item) => ({ value: item.id, label: item.fullName })) ?? []),
        ]}
        onChange={(value) => {
          setDriverId(value === 'none' ? '' : value);
        }}
      />
      {!van && <p className="text-ink2">{t('van.creates')}</p>}
    </Dialog>
  );
}

type Invitation = ResponseOf<typeof api.vehicles.invite>;

/** The phone that rides in a van: pairing, stopping and replacing it. */
function PhoneDialog({ van, onClose }: { van: Vehicle; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const { me, can } = useSession();
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [asking, setAsking] = useState<'withdraw' | 'retry' | null>(null);
  const refresh = [api.vehicles.list, api.vanTours.get];
  const stop = () => {
    setAsking(null);
  };
  const invite = useAction(api.vehicles.invite, { refresh, onDone: setInvitation });
  const withdraw = useAction(api.vehicles.withdrawDevice, {
    refresh,
    onDone: () => {
      toast(t('phone.withdrawn'));
      stop();
    },
  });
  const retry = useAction(api.vehicles.retryDevice, {
    refresh,
    onDone: () => {
      toast(t('phone.retried'));
      stop();
    },
  });
  const { device } = van;
  const isPaired = device?.status === 'ACTIVE' || device?.status === 'QUARANTINED';
  if (asking === 'withdraw')
    return (
      <ReasonDialog
        danger
        title={t('phone.withdraw')}
        confirm={t('phone.withdraw')}
        error={withdraw.error}
        busy={withdraw.isPending}
        onClose={stop}
        onConfirm={(reason) => {
          withdraw.mutate({ params: { id: van.id }, body: { reason, acceptsLoss: true } });
        }}
      >
        <p>
          {t(
            van.currentTour?.status === 'OPEN'
              ? 'phone.withdrawOpen'
              : van.currentTour?.status === 'LOADED'
                ? 'phone.withdrawLoaded'
                : 'phone.withdrawText',
          )}
        </p>
      </ReasonDialog>
    );
  if (asking === 'retry')
    return (
      <ReasonDialog
        title={t('phone.retry')}
        confirm={t('phone.retry')}
        error={retry.error}
        busy={retry.isPending}
        onClose={stop}
        onConfirm={(reason) => {
          retry.mutate({ params: { id: van.id }, body: { reason } });
        }}
      >
        <p>{t('phone.retryText')}</p>
      </ReasonDialog>
    );
  return (
    <Dialog
      title={
        <>
          {t('phone.title')} <Figure>{van.plate}</Figure>
        </>
      }
      onClose={onClose}
      onSubmit={() => {
        if (isPaired || invitation) onClose();
        else invite.mutate({ params: { id: van.id } });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.close')}</Button>
          {!isPaired && !invitation && (
            <Button type="submit" variant="primary" busy={invite.isPending}>
              {t('phone.pair')}
            </Button>
          )}
        </>
      }
    >
      {invite.error && <ErrorNotice error={invite.error} />}
      {invitation && !isPaired ? (
        <div>
          <p>{t('phone.codeText')}</p>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3 bg-carbon-deep px-4 py-3 text-sheet">
            <Figure className="text-net leading-tight font-semibold tracking-[0.08em]">
              {invitation.code.replace(/^(.{5})(.+)$/, '$1 $2')}
            </Figure>
          </div>
          <dl className="mt-3 grid gap-1.5">
            <div className="flex justify-between gap-4">
              <dt className="text-ink2">{t('phone.tenant')}</dt>
              <dd>
                <Figure className="font-semibold">{me.tenant.slug}</Figure>
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-ink2">{t('phone.validUntil')}</dt>
              <dd>
                <InstantText value={invitation.expiresAt} />
              </dd>
            </div>
          </dl>
        </div>
      ) : (
        <>
          <div>
            <PhoneState device={device} />
            {device?.appVersion && (
              <p className="mt-1 text-label text-ink2">
                {t('phone.version')} <Figure>{device.appVersion}</Figure>
              </p>
            )}
          </div>
          <p className="text-ink2">{t(isPaired ? 'phone.pairedHint' : 'phone.pairHint')}</p>
          {isPaired && (
            <div className="flex flex-wrap gap-5">
              {device.status === 'QUARANTINED' && can(api.vehicles.retryDevice) && (
                <Button
                  variant="quiet"
                  onClick={() => {
                    setAsking('retry');
                  }}
                >
                  {t('phone.retry')}
                </Button>
              )}
              {can(api.vehicles.withdrawDevice) && (
                <Button
                  variant="quiet"
                  onClick={() => {
                    setAsking('withdraw');
                  }}
                >
                  {t('phone.withdraw')}
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </Dialog>
  );
}
