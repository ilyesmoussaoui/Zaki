import {
  Box,
  Button,
  CheckField,
  Chip,
  cx,
  DataTable,
  EmptyState,
  ErrorNotice,
  Figure,
  LoadingLine,
  NetPanel,
  TextField,
  useFormCheck,
  useServerFieldErrors,
  useShortcuts,
  useToast,
  Workspace,
  type Column,
} from '@zaki/ui';
import { api, type DeliveryRoute, type DeliveryRouteDetail } from '@zaki/contracts';
import { useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import { ClientPicker } from '../pickers/index.js';
import { useSession } from '../session.js';
import { LedgerPage } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import { VANS } from './parts.js';

export const ROUTES = `${VANS}/routes`;
/** The Algerian week starts on Sunday, day 7 of the API. */
const WEEK = [7, 1, 2, 3, 4, 5, 6] as const;

export function RouteList({ tabs }: { tabs: ReactNode }) {
  const t = useT();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const list = useApi(api.deliveryRoutes.list, {});
  const columns: Column<DeliveryRoute>[] = [
    {
      key: 'name',
      header: t('route.title'),
      share: 2.6,
      cell: (row) => (
        <b className="font-semibold">
          <bdi>{row.name}</bdi>
        </b>
      ),
    },
    {
      key: 'code',
      header: t('field.code'),
      share: 0.9,
      cell: (row) => <Figure className="text-ink2">{row.code}</Figure>,
    },
    {
      key: 'days',
      header: t('route.days'),
      share: 3,
      cell: (row) => <Days value={row.weekdays} />,
    },
    {
      key: 'stops',
      header: t('route.stops'),
      share: 0.9,
      figure: true,
      cell: (row) => <Figure>{row.stopCount}</Figure>,
    },
    {
      key: 'state',
      header: '',
      share: 1,
      cell: (row) => row.isArchived && <Chip>{t('route.archived')}</Chip>,
    },
  ];
  return (
    <LedgerPage title={t('page.tours.vans')} filters={tabs}>
      {list.error ? (
        <ErrorNotice error={list.error} />
      ) : (
        <DataTable
          label={t('route.plural')}
          columns={columns}
          rows={list.data?.items}
          rowKey={(row) => row.id}
          rowHref={(row) => `${ROUTES}/${row.id}`}
          loading={list.isFetching}
          empty={<EmptyState title={t('route.none')}>{t('route.noneHint')}</EmptyState>}
        />
      )}
      {can(api.deliveryRoutes.create) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            navigate(`${ROUTES}/new`);
          }}
        >
          {t('route.new')}
        </PrimaryAction>
      )}
    </LedgerPage>
  );
}

function Days({ value }: { value: readonly number[] }) {
  const t = useT();
  return (
    <span className="flex flex-wrap gap-1">
      {WEEK.map((day) => (
        <span
          key={day}
          className={cx(
            'inline-flex h-6 min-w-9 items-center justify-center px-1 text-label',
            value.includes(day) ? 'bg-ink text-sheet' : 'text-ink3',
          )}
        >
          {t(`day.${day}`)}
          {!value.includes(day) && <span className="sr-only"> {t('state.no')}</span>}
        </span>
      ))}
    </span>
  );
}

export function RouteSheet({ id }: { id: string }) {
  const isNew = id === 'new';
  const query = useApi(api.deliveryRoutes.get, { params: { id } }, { enabled: !isNew });
  if (isNew) return <RouteEditor route={null} />;
  if (query.data) return <RouteEditor key={query.data.version} route={query.data} />;
  return (
    <div className="flex-1 bg-sheet">
      <LoadingLine active={query.isFetching} />
      {query.error && <ErrorNotice className="m-5" error={query.error} />}
    </div>
  );
}

type Stop = DeliveryRouteDetail['stops'][number];

/** The clients of a sector, in the order the van passes by them. */
function RouteEditor({ route }: { route: DeliveryRouteDetail | null }) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [code, setCode] = useState(route?.code ?? '');
  const [title, setTitle] = useState(route?.name ?? '');
  const [weekdays, setWeekdays] = useState<readonly number[]>(route?.weekdays ?? []);
  const [stops, setStops] = useState<readonly Stop[]>(route?.stops ?? []);
  const [isArchived, setArchived] = useState(route?.isArchived ?? false);
  const mayEdit = can(route ? api.deliveryRoutes.update : api.deliveryRoutes.create);
  const leave = () => {
    navigate(ROUTES);
  };
  useShortcuts([{ combo: 'Escape', label: t('action.close'), run: leave }]);
  const content = {
    name: title,
    weekdays: [...weekdays].sort((a, b) => a - b),
    stops: stops.map(({ clientId }) => clientId),
  };
  const createForm = useFormCheck(api.deliveryRoutes.create.body, { ...content, code });
  const updateForm = useFormCheck(api.deliveryRoutes.update.body, {
    ...content,
    isArchived,
    version: route?.version ?? 1,
  });
  const done = {
    refresh: [api.deliveryRoutes.list, api.deliveryRoutes.get],
    onDone: (saved: DeliveryRouteDetail) => {
      toast(t('route.saved', { route: saved.name }));
      leave();
    },
  };
  const create = useAction(api.deliveryRoutes.create, done);
  const update = useAction(api.deliveryRoutes.update, done);
  const failure = create.error ?? update.error;
  const errors = { ...useServerFieldErrors(failure), ...(route ? updateForm : createForm).errors };
  const move = (index: number, by: -1 | 1) => {
    setStops((current) => {
      const next = [...current];
      const [stop] = next.splice(index, 1);
      if (stop) next.splice(index + by, 0, stop);
      return next;
    });
  };
  return (
    <>
      <Workspace
        aside={
          <>
            <Box title={t('route.days')}>
              <div className="grid gap-2">
                {WEEK.map((day) => (
                  <CheckField
                    key={day}
                    label={t(`day.long.${day}`)}
                    checked={weekdays.includes(day)}
                    disabled={!mayEdit}
                    onChange={(checked) => {
                      setWeekdays((current) =>
                        checked ? [...current, day] : current.filter((item) => item !== day),
                      );
                    }}
                  />
                ))}
              </div>
            </Box>
            {route && mayEdit && (
              <Box>
                <CheckField
                  label={t('route.archive')}
                  checked={isArchived}
                  onChange={setArchived}
                />
              </Box>
            )}
            <NetPanel label={t('route.stops')}>{stops.length}</NetPanel>
          </>
        }
      >
        <div className="px-5 pt-5 pb-4">
          <h1 className="text-title">{route ? <bdi>{route.name}</bdi> : t('route.new')}</h1>
          <div className="mt-4 grid gap-4 sm:grid-cols-[160px_1fr]">
            <TextField
              code
              autoFocus={!route}
              label={t('field.code')}
              value={code}
              error={errors.code}
              disabled={route !== null}
              onChange={(event) => {
                setCode(event.target.value.toUpperCase());
              }}
            />
            <TextField
              label={t('field.name')}
              value={title}
              error={errors.name}
              disabled={!mayEdit}
              onChange={(event) => {
                setTitle(event.target.value);
              }}
            />
          </div>
        </div>
        {failure && <ErrorNotice error={failure} />}
        <section className="border-t border-ink px-5 pt-4 pb-6">
          <h2 className="text-name">{t('route.order')}</h2>
          <p className="mt-1 mb-3 text-ink2">{t('route.orderHint')}</p>
          {mayEdit && (
            <div className="mb-3 max-w-[720px]">
              <ClientPicker
                key={stops.length}
                autoFocus={stops.length > 0}
                onChoose={(client) => {
                  setStops((current) =>
                    current.some(({ clientId }) => clientId === client.id)
                      ? current
                      : [
                          ...current,
                          {
                            clientId: client.id,
                            code: client.code,
                            name: client.legalName,
                            nameAr: client.legalNameAr,
                            address: client.commune
                              ? name(client.commune.nameFr, client.commune.nameAr)
                              : null,
                          },
                        ],
                  );
                }}
              />
            </div>
          )}
          <ol aria-label={t('route.order')}>
            {stops.map((stop, index) => (
              <li
                key={stop.clientId}
                className="grid min-h-12 grid-cols-[28px_20px_1fr_auto] items-center gap-2 border-b border-rule2"
              >
                <Figure className="text-ink3">{index + 1}</Figure>
                <span aria-hidden="true" className="relative flex h-full items-center">
                  <span
                    className={cx(
                      'absolute start-[5px] w-0.5 bg-ink',
                      index === 0 ? 'top-1/2' : 'top-0',
                      index === stops.length - 1 ? 'bottom-1/2' : 'bottom-0',
                    )}
                  />
                  <span className="relative size-3 rounded-full border-2 border-ink bg-sheet" />
                </span>
                <span className="min-w-0 py-1.5">
                  <bdi className="block truncate font-medium">{name(stop.name, stop.nameAr)}</bdi>
                  <span className="block truncate text-label text-ink2">
                    <Figure>{stop.code}</Figure>
                    {stop.address && (
                      <>
                        {' '}
                        <bdi>{stop.address}</bdi>
                      </>
                    )}
                  </span>
                </span>
                {mayEdit && (
                  <span className="flex gap-3">
                    <Button
                      variant="quiet"
                      disabled={index === 0}
                      aria-label={t('route.upOf', { client: stop.name })}
                      onClick={() => {
                        move(index, -1);
                      }}
                    >
                      {t('route.up')}
                    </Button>
                    <Button
                      variant="quiet"
                      disabled={index === stops.length - 1}
                      aria-label={t('route.downOf', { client: stop.name })}
                      onClick={() => {
                        move(index, 1);
                      }}
                    >
                      {t('route.down')}
                    </Button>
                    <Button
                      variant="quiet"
                      aria-label={t('route.removeOf', { client: stop.name })}
                      onClick={() => {
                        setStops((current) =>
                          current.filter(({ clientId }) => clientId !== stop.clientId),
                        );
                      }}
                    >
                      {t('action.remove')}
                    </Button>
                  </span>
                )}
              </li>
            ))}
          </ol>
          {stops.length === 0 && <EmptyState title={t('route.empty')} />}
        </section>
      </Workspace>
      {mayEdit && (
        <PrimaryAction
          busy={create.isPending || update.isPending}
          onRun={() => {
            if (route) {
              const body = updateForm.check();
              if (body) update.mutate({ params: { id: route.id }, body });
            } else {
              const body = createForm.check();
              if (body) create.mutate({ body });
            }
          }}
        >
          {t('action.save')}
        </PrimaryAction>
      )}
    </>
  );
}
