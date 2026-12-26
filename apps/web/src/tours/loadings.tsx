import {
  Amount,
  AmountField,
  Box,
  Button,
  DateText,
  EmptyState,
  EntryGrid,
  ErrorNotice,
  Figure,
  Line,
  LoadingLine,
  Meter,
  NetPanel,
  problemOf,
  Quantity,
  Segmented,
  SelectField,
  useCellFocus,
  useShortcuts,
  useToast,
  Workspace,
  type Column,
  type EntryColumn,
} from '@zaki/ui';
import { api, type api as Api, type TourDetail, type TourSummary } from '@zaki/contracts';
import { useRef, useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { call, useAction, useApi, useApiPages } from '../api.js';
import { add, compare, isPositive, isZero, multiply, quotient, share, sum } from '../decimal.js';
import { GoodsEntry, useGoodsScan } from '../pickers/index.js';
import { useSession } from '../session.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { useNextUnit } from '../shared/units.js';
import { PrimaryAction } from '../shell/primary-action.js';
import {
  figureCell,
  keyed,
  lineOf,
  packFields,
  useGoodsColumns,
  type GoodsLine,
} from '../stock/goods.js';
import { useWarehouses } from '../stock/use-warehouses.js';
import { PrintAction } from '../shared/printing.js';
import { useT } from './messages.js';
import { LOADINGS, MOVED, TODAY_PAGE, TourChip, VanName } from './parts.js';
import { ReadinessNotice, useReadiness } from './readiness.js';
import { useOfficeCashboxes } from './tour.js';

export function Loadings() {
  const [, params] = useRoute(`${LOADINGS}/:id`);
  return params ? <LoadingScreen key={params.id} id={params.id} /> : <LoadingList />;
}

type Filter = 'PLANNED' | 'LOADED' | 'all';

function LoadingList() {
  const t = useT();
  const [filter, setFilter] = useState<Filter>('PLANNED');
  const list = useApiPages(api.vanTours.list, {
    query: filter === 'all' ? {} : { status: filter },
  });
  const columns: Column<TourSummary>[] = [
    {
      key: 'van',
      header: t('van.title'),
      share: 1.5,
      cell: (row) => <VanName van={row.vehicle} />,
    },
    {
      key: 'date',
      header: t('field.date'),
      share: 1,
      cell: (row) => <DateText value={row.tourDate} />,
    },
    {
      key: 'driver',
      header: t('tour.driver'),
      share: 1.7,
      cell: (row) => <bdi>{row.driver.fullName}</bdi>,
    },
    {
      key: 'route',
      header: t('route.title'),
      share: 1.8,
      cell: (row) => (row.route ? <bdi>{row.route.name}</bdi> : t('tour.noRoute')),
    },
    {
      key: 'number',
      header: t('tour.number'),
      share: 1.4,
      cell: (row) => <Figure className="text-ink2">{row.number}</Figure>,
    },
    {
      key: 'state',
      header: t('list.state'),
      share: 1.1,
      cell: (row) => <TourChip status={row.status} />,
    },
  ];
  return (
    <LedgerPage
      title={t('page.tours.loadings')}
      hint={t('load.hint')}
      filters={
        <Segmented<Filter>
          label={t('list.state')}
          value={filter}
          options={(['PLANNED', 'LOADED', 'all'] as const).map((value) => ({
            value,
            label: t(`load.filter.${value}`),
          }))}
          onChange={setFilter}
        />
      }
    >
      <PagedTable
        pages={list}
        label={t('page.tours.loadings')}
        columns={columns}
        rowKey={(row) => row.id}
        rowHref={(row) => `${LOADINGS}/${row.id}`}
        empty={<EmptyState title={t('load.none')}>{t('load.noneHint')}</EmptyState>}
      />
    </LedgerPage>
  );
}

function LoadingScreen({ id }: { id: string }) {
  const { can } = useSession();
  const query = useApi(api.vanTours.get, { params: { id } });
  const tour = query.data;
  if (tour?.status === 'PLANNED' && can(api.vanTours.load)) return <LoadEditor tour={tour} />;
  if (tour) return <LoadView tour={tour} />;
  return (
    <div className="flex-1 bg-sheet">
      <LoadingLine active={query.isFetching} />
      {query.error && <ErrorNotice className="m-5" error={query.error} />}
    </div>
  );
}

function SlipHead({ tour }: { tour: TourDetail }) {
  const t = useT();
  return (
    <>
      <h1 className="text-title">
        {t('load.title')} {tour.loading && <Figure>{tour.loading.number}</Figure>}
      </h1>
      <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-ink2">
        <TourChip status={tour.status} />
        <Figure className="font-semibold text-ink">{tour.vehicle.plate}</Figure>
        <bdi className="text-ink">{tour.driver.fullName}</bdi>
        <DateText value={tour.tourDate} />
        <Figure>{tour.number}</Figure>
      </p>
    </>
  );
}

const useLeave = (href: string) => {
  const t = useT();
  const [, navigate] = useLocation();
  useShortcuts([
    {
      combo: 'Escape',
      label: t('action.close'),
      run: () => {
        navigate(href);
      },
    },
  ]);
};

interface LoadLine extends GoodsLine {
  /** Gross weight of one pack, when the product card has it. */
  readonly kg: string | null;
  /** On the shelves of each depot, in base units. Unknown for goods taken from an old slip. */
  readonly shelves: Api.ProductHit['stock'] | null;
}
/** Half-typed slips, kept while the person looks at another page. */
const DRAFTS = new Map<string, readonly LoadLine[]>();

const loadLineOf = (hit: Api.ProductHit, packagingId?: string): LoadLine | undefined => {
  const line = lineOf(hit, packagingId);
  return (
    line && {
      ...line,
      kg: hit.packagings.find(({ id }) => id === line.packagingId)?.grossWeightKg ?? null,
      shelves: hit.stock,
    }
  );
};

function LoadEditor({ tour }: { tour: TourDetail }) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const [, navigate] = useLocation();
  const vans = useApi(api.vehicles.list, {});
  const van = vans.data?.items.find(({ id }) => id === tour.vehicle.id);
  const depots = useWarehouses().filter((item) => item.kind !== 'VAN' && item.canIssue);
  const cashboxes = useOfficeCashboxes();
  const [lines, setStored] = useState<readonly LoadLine[]>(() => DRAFTS.get(tour.id) ?? []);
  const [depot, setDepot] = useState('');
  const [cashbox, setCashbox] = useState('');
  const [typedFloat, setTypedFloat] = useState('');
  const [float, setFloat] = useState<string | null>('0');
  const [tried, setTried] = useState(false);
  const entry = useRef<HTMLInputElement>(null);
  const { container, focusCell } = useCellFocus();
  const nextUnit = useNextUnit();
  const readiness = useReadiness(tour.route?.id);
  useLeave(`${TODAY_PAGE}/${tour.id}`);

  const from = depot || (depots.find((item) => item.isDefault) ?? depots[0])?.id || '';
  const cashboxId = cashbox || (cashboxes[0]?.id ?? '');
  const load = useAction(api.vanTours.load, {
    refresh: MOVED,
    onDone: (loaded) => {
      DRAFTS.delete(tour.id);
      toast(t('load.done', { number: loaded.loading?.number ?? '' }));
      navigate(`${LOADINGS}/${tour.id}`);
    },
  });
  const setLines = (change: (current: readonly LoadLine[]) => readonly LoadLine[]) => {
    load.reset();
    setStored((current) => {
      const next = change(current);
      DRAFTS.set(tour.id, next);
      return next;
    });
  };
  const edit = (key: string, change: Partial<LoadLine>) => {
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...change } : line)),
    );
  };
  const put = (hit: Api.ProductHit, packagingId?: string, scanned = false) => {
    const line = loadLineOf(hit, packagingId);
    if (!line) return undefined;
    const twin = lines.find(
      (item) => item.productId === line.productId && item.packagingId === line.packagingId,
    );
    if (twin && !scanned) {
      focusCell(twin.key, 'quantity');
      return undefined;
    }
    if (twin) {
      const quantity = add(twin.quantity, '1');
      edit(twin.key, { quantity });
      return quantity;
    }
    setLines((current) => [...current, line]);
    if (!scanned) focusCell(line.key, 'quantity');
    return undefined;
  };
  useGoodsScan((hit, packagingId) => put(hit, packagingId, true));

  const pieces = (line: LoadLine) => multiply(line.quantity, line.packQuantity);
  const onShelf = (line: LoadLine) =>
    line.shelves === null
      ? null
      : (line.shelves.find(({ warehouseId }) => warehouseId === from)?.available ?? '0');
  const isShort = (line: LoadLine) => {
    const there = onShelf(line);
    return there !== null && compare(pieces(line), there) > 0;
  };
  const refused = new Set(
    (load.error ? (problemOf(load.error).fields ?? []) : []).map(({ path }) =>
      path.replace(/^products\./, ''),
    ),
  );
  const columns: EntryColumn<LoadLine>[] = [
    ...useGoodsColumns<LoadLine>((row) => {
      void nextUnit(row.productId, row.packagingId).then((pack) => {
        if (pack) edit(row.key, { ...packFields(pack), kg: pack.grossWeightKg });
      });
    }),
    {
      key: 'quantity',
      header: t('column.quantity'),
      share: 1,
      figure: true,
      cell: (row) => <Quantity value={row.quantity} className="font-semibold" />,
      edit: figureCell<LoadLine>({
        label: (row) => t('load.quantityOf', { product: row.sku }),
        value: (row) => row.quantity,
        accept: isPositive,
        onChange: (row, quantity) => {
          edit(row.key, { quantity });
        },
      }),
    },
    {
      key: 'pieces',
      header: t('load.pieces'),
      share: 1,
      figure: true,
      cell: (row) => <Quantity value={pieces(row)} className="text-ink2" />,
    },
    {
      key: 'shelf',
      header: t('load.shelf'),
      share: 1,
      figure: true,
      cell: (row) => {
        const there = onShelf(row);
        return (
          there !== null && (
            <Quantity value={there} className={isShort(row) ? 'text-stamp' : 'text-ink2'} />
          )
        );
      },
    },
  ];
  const run = () => {
    setTried(true);
    if (window.document.activeElement instanceof HTMLElement) window.document.activeElement.blur();
    if (container.current?.querySelector('[aria-invalid="true"]') || float === null) return;
    if (lines.length === 0) {
      entry.current?.focus();
      return;
    }
    load.mutate({
      params: { id: tour.id },
      body: {
        version: tour.version,
        fromWarehouseId: from,
        lines: lines.map(({ productId, packagingId, quantity }) => ({
          productId,
          packagingId,
          quantity,
        })),
        float: isZero(float) ? null : { fromCashboxId: cashboxId, amount: float },
      },
    });
  };
  const weights = lines.map(({ kg, quantity }) => kg !== null && multiply(kg, quantity));
  const known = weights.filter((kg) => kg !== false);
  const weight = sum(known);
  return (
    <>
      <Workspace
        aside={
          <>
            <Box title={t('load.origin')}>
              <SelectField
                label={t('load.from')}
                value={from}
                options={depots.map((item) => ({
                  value: item.id,
                  label: name(item.name, item.nameAr),
                }))}
                onChange={setDepot}
              />
            </Box>
            <Box title={t('tour.float')}>
              <div className="grid gap-3">
                <AmountField
                  label={t('load.floatAmount')}
                  optional
                  hint={t('load.floatHint')}
                  value={typedFloat}
                  error={float === null && tried ? t('field.invalid') : undefined}
                  onChange={(typed, wire) => {
                    setTypedFloat(typed);
                    setFloat(typed.trim() === '' ? '0' : wire);
                  }}
                />
                {float !== null && !isZero(float) && (
                  <SelectField
                    label={t('load.floatFrom')}
                    value={cashboxId}
                    options={cashboxes.map((box) => ({
                      value: box.id,
                      label: name(box.name, box.nameAr),
                    }))}
                    onChange={setCashbox}
                  />
                )}
              </div>
            </Box>
            {known.length > 0 && (
              <Box title={t('load.weight')}>
                <Line
                  label={t('load.weightTotal')}
                  note={
                    known.length < lines.length
                      ? t('load.weightPartial', { count: lines.length - known.length })
                      : undefined
                  }
                >
                  <Quantity value={weight} /> kg
                </Line>
                {van?.capacityKg && (
                  <>
                    <Line label={t('van.capacity')}>
                      <Quantity value={van.capacityKg} /> kg
                    </Line>
                    <Meter
                      label={t('load.weight')}
                      used={share(weight, van.capacityKg)}
                      limit={100}
                    />
                  </>
                )}
              </Box>
            )}
            <NetPanel label={t('load.total')} below={t('load.lines', { count: lines.length })}>
              <Quantity value={sum(lines.map(pieces))} />
            </NetPanel>
          </>
        }
      >
        <div className="flex flex-wrap items-start justify-between gap-4 px-5 pt-5 pb-4">
          <div>
            <SlipHead tour={tour} />
          </div>
          {lines.length === 0 && (
            <LastLoad
              tour={tour}
              onTake={(taken) => {
                setLines(() => taken);
              }}
            />
          )}
        </div>
        <ReadinessNotice readiness={readiness} className="mx-5 mb-4" />
        {load.error && <ErrorNotice error={load.error} />}
        <EntryGrid
          label={t('load.title')}
          columns={columns}
          rows={lines}
          rowKey={(row) => row.key}
          rowTone={(row) =>
            refused.has(row.productId) ? 'bad' : isShort(row) ? 'warn' : undefined
          }
          container={container}
          minWidth={720}
          onRemove={(row) => {
            setLines((current) => current.filter((line) => line.key !== row.key));
          }}
          onEnd={() => entry.current?.focus()}
          entry={
            <GoodsEntry
              count={lines.length}
              clientId={undefined}
              inputRef={entry}
              onChoose={(hit) => {
                put(hit);
              }}
              onUp={() => {
                const last = lines.at(-1);
                if (last) focusCell(last.key, 'quantity');
              }}
            />
          }
        />
        {lines.some(isShort) && <p className="px-5 py-3 text-warn">{t('load.short')}</p>}
      </Workspace>
      {readiness?.document !== null && (
        <PrimaryAction busy={load.isPending} onRun={run}>
          {t('load.ship')}
        </PrimaryAction>
      )}
    </>
  );
}

/** Most mornings the van takes what it took last time. */
function LastLoad({
  tour,
  onTake,
}: {
  tour: TourDetail;
  onTake: (lines: readonly LoadLine[]) => void;
}) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const past = useApi(api.vanTours.list, {
    query: { vehicleId: tour.vehicle.id, status: 'RECONCILED', limit: 1 },
  });
  const last = past.data?.items[0];
  if (!last) return null;
  const take = async () => {
    setBusy(true);
    try {
      const { loading } = await call(api.vanTours.get, { params: { id: last.id } });
      const lines = new Map<string, LoadLine>();
      for (const line of loading?.lines ?? []) {
        const key = `${line.productId} ${line.packagingId}`;
        const twin = lines.get(key);
        // One product in two lots is one line here: the depot picks the lots again.
        if (twin) {
          lines.set(key, { ...twin, quantity: add(twin.quantity, line.packagingQuantity) });
          continue;
        }
        lines.set(
          key,
          keyed({
            productId: line.productId,
            sku: line.sku,
            nameFr: line.nameFr,
            nameAr: line.nameAr,
            packagingId: line.packagingId,
            packFr: line.packaging,
            packAr: line.packagingAr,
            packQuantity: quotient(line.quantity, line.packagingQuantity),
            quantity: line.packagingQuantity,
            kg: null,
            shelves: null,
          }),
        );
      }
      onTake([...lines.values()]);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Button busy={busy} onClick={() => void take()}>
      {t('load.sameAs')} <DateText value={last.tourDate} />
    </Button>
  );
}

type SlipLine = NonNullable<TourDetail['loading']>['lines'][number];

/** The slip as it left, and what the driver counted before starting. */
function LoadView({ tour }: { tour: TourDetail }) {
  const t = useT();
  const name = useNames();
  const { container } = useCellFocus();
  const { loading } = tour;
  useLeave(LOADINGS);
  const lines = loading?.lines ?? [];
  const isChecked = lines.some(({ received }) => received !== null);
  const differs = (line: SlipLine) =>
    line.received !== null && compare(line.received, line.quantity) !== 0;
  const columns: EntryColumn<SlipLine>[] = [
    {
      key: 'sku',
      header: t('column.reference'),
      share: 1.2,
      cell: (row) => <Figure className="text-ink2">{row.sku}</Figure>,
    },
    {
      key: 'name',
      header: t('column.name'),
      share: 3,
      cell: (row) => (
        <>
          <bdi>{name(row.nameFr, row.nameAr)}</bdi>
          {row.lotNumber && (
            <span className="ms-2 text-label text-ink2">
              {t('goods.lot')} <Figure>{row.lotNumber}</Figure>
            </span>
          )}
        </>
      ),
    },
    {
      key: 'packs',
      header: t('column.unit'),
      share: 1.6,
      figure: true,
      cell: (row) => (
        <>
          <Quantity value={row.packagingQuantity} /> {name(row.packaging, row.packagingAr)}
        </>
      ),
    },
    {
      key: 'pieces',
      header: t('load.pieces'),
      share: 1,
      figure: true,
      cell: (row) => <Quantity value={row.quantity} className="font-semibold" />,
    },
    ...(isChecked
      ? [
          {
            key: 'received',
            header: t('load.received'),
            share: 1.2,
            figure: true,
            cell: (row: SlipLine) =>
              row.received !== null && (
                <Quantity value={row.received} className={differs(row) ? 'text-stamp' : ''} />
              ),
          },
        ]
      : []),
  ];
  return (
    <Workspace
      aside={
        <>
          <Box title={t('load.origin')}>
            <Line label={t('load.from')}>{loading && <bdi>{loading.from.name}</bdi>}</Line>
            <Line label={t('tour.float')}>
              <Amount value={tour.openingCash} />
            </Line>
          </Box>
          <NetPanel label={t('load.total')} below={t('load.lines', { count: lines.length })}>
            <Quantity value={sum(lines.map(({ quantity }) => quantity))} />
          </NetPanel>
        </>
      }
    >
      <div className="px-5 pt-5 pb-4">
        <SlipHead tour={tour} />
        <p className="mt-2 text-ink2">
          {t(
            isChecked
              ? lines.some(differs)
                ? 'load.checkedDiffers'
                : 'load.checked'
              : tour.status === 'LOADED'
                ? 'load.waiting'
                : 'load.nothing',
          )}
        </p>
      </div>
      {lines.length > 0 && (
        <EntryGrid
          label={t('load.title')}
          columns={columns}
          rows={lines}
          rowKey={(row) => `${row.productId} ${row.packagingId} ${row.lotId ?? ''}`}
          rowTone={(row) => (differs(row) ? 'warn' : undefined)}
          container={container}
          minWidth={680}
        />
      )}
      {loading?.transferId && (
        <PrintAction
          endpoint={api.prints.stockTransfer}
          id={loading.transferId}
          papers={['A4', 'A5', 'THERMAL_80', 'THERMAL_58']}
        />
      )}
    </Workspace>
  );
}
