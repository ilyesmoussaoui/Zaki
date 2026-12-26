import {
  Button,
  Chip,
  DateText,
  Dialog,
  EmptyState,
  EntryGrid,
  ErrorNotice,
  Figure,
  InstantText,
  LoadingLine,
  Quantity,
  Segmented,
  SelectField,
  TextField,
  useCellFocus,
  useShortcuts,
  useToast,
  type Column,
  type EntryColumn,
  type Tone,
} from '@zaki/ui';
import { api, type api as Api, type ApiClient, type ResponseOf } from '@zaki/contracts';
import { keyOf } from '@zaki/ui/data';
import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { call, useAction, useApi, useApiPages } from '../api.js';
import { add, compare, isNegative, isPositive, multiply, subtract, typing } from '../decimal.js';
import { useLotColumns, type LotFields } from '../lots/columns.js';
import { GoodsEntry, useGoodsScan } from '../pickers/index.js';
import { useSession } from '../session.js';
import { AutosaveStore, useAutosave, type Saved } from '../shared/autosave.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { useNextUnit } from '../shared/units.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { figureCell, keyed, lineOf, packFields, useGoodsColumns, type GoodsLine } from './goods.js';
import { useWarehouses } from './use-warehouses.js';
import { PrintAction } from '../shared/printing.js';
import { useT } from './messages.js';

const TRANSFERS = '/stock/transfers';
type Status = Api.StockTransfer['status'];
const TONES: Record<Status, Tone> = {
  DRAFT: 'mute',
  IN_TRANSIT: 'sel',
  PARTIALLY_RECEIVED: 'warn',
  RECEIVED: 'ok',
  DISCARDED: 'mute',
};
const MOVED = [
  api.stockTransfers.list,
  api.stockTransfers.get,
  api.stock.levels,
  api.stock.movements,
  api.products.search,
];

export function Transfers() {
  const [, params] = useRoute(`${TRANSFERS}/:id`);
  // A new paper gets its address with its first line. It stays the same paper on screen.
  const [born, setBorn] = useState<string | null>(null);
  if (!params) return <TransferList />;
  const seat = params.id === born ? 'new' : params.id;
  return <TransferScreen key={seat} id={params.id} isNew={seat === 'new'} onBorn={setBorn} />;
}

type Filter = 'all' | 'DRAFT' | 'IN_TRANSIT' | 'RECEIVED';
type Summary = ResponseOf<typeof api.stockTransfers.list>['items'][number];

function useDepotName() {
  const name = useNames();
  const warehouses = useWarehouses();
  return (id: string) => {
    const depot = warehouses.find((item) => item.id === id);
    return depot ? name(depot.name, depot.nameAr) : '';
  };
}

function TransferList() {
  const t = useT();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const depotName = useDepotName();
  const [filter, setFilter] = useState<Filter>('all');
  const list = useApiPages(api.stockTransfers.list, {
    query: filter === 'all' ? {} : { status: filter },
  });
  const columns: Column<Summary>[] = [
    {
      key: 'number',
      header: t('count.number'),
      share: 1.5,
      cell: (row) => (row.number ? <Figure>{row.number}</Figure> : t('transfer.draft')),
    },
    {
      key: 'date',
      header: t('count.date'),
      share: 1,
      cell: (row) => <DateText value={row.transferDate} />,
    },
    {
      key: 'from',
      header: t('transfer.from'),
      share: 1.8,
      cell: (row) => depotName(row.fromWarehouseId),
    },
    {
      key: 'to',
      header: t('transfer.to'),
      share: 1.8,
      cell: (row) => depotName(row.toWarehouseId),
    },
    {
      key: 'state',
      header: t('list.state'),
      share: 1.3,
      cell: (row) => <Chip tone={TONES[row.status]}>{t(`transfer.${row.status}`)}</Chip>,
    },
    {
      key: 'lines',
      header: t('transfer.lines'),
      share: 0.8,
      figure: true,
      cell: (row) => <Figure>{row.lineCount}</Figure>,
    },
  ];
  return (
    <LedgerPage
      title={t('page.stock.transfers')}
      filters={
        <Segmented<Filter>
          label={t('list.state')}
          value={filter}
          options={(['all', 'DRAFT', 'IN_TRANSIT', 'RECEIVED'] as const).map((value) => ({
            value,
            label: value === 'all' ? t('transfer.all') : t(`transfer.${value}`),
          }))}
          onChange={setFilter}
        />
      }
    >
      <PagedTable
        pages={list}
        label={t('page.stock.transfers')}
        columns={columns}
        rowKey={(row) => row.id}
        rowHref={(row) => `${TRANSFERS}/${row.id}`}
        empty={<EmptyState title={t('transfer.none')}>{t('transfer.noneHint')}</EmptyState>}
      />
      {can(api.stockTransfers.create) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            navigate(`${TRANSFERS}/new`);
          }}
        >
          {t('transfer.new')}
        </PrimaryAction>
      )}
    </LedgerPage>
  );
}

interface TransferState extends Saved<Api.StockTransfer> {
  readonly from: string;
  readonly to: string;
  readonly notes: string;
  readonly lines: readonly GoodsLine[];
}

class TransferStore extends AutosaveStore<Api.StockTransfer, TransferState> {
  readonly #call: ApiClient;
  readonly #onSaved: (document: Api.StockTransfer) => void;
  constructor(
    client: ApiClient,
    start: Api.StockTransfer | null,
    onSaved: (document: Api.StockTransfer) => void,
  ) {
    super({
      document: start,
      pending: false,
      error: null,
      from: start?.fromWarehouseId ?? '',
      to: start?.toWarehouseId ?? '',
      notes: start?.notes ?? '',
      lines: start?.lines.map((line) => keyed(goodsOf(line))) ?? [],
    });
    this.#call = client;
    this.#onSaved = onSaved;
  }
  change(change: Partial<Pick<TransferState, 'from' | 'to' | 'notes' | 'lines'>>) {
    this.touch(change);
  }
  edit(key: string, change: Partial<GoodsLine>) {
    this.touch({
      lines: this.snapshot().lines.map((line) =>
        line.key === key ? { ...line, ...change } : line,
      ),
    });
  }
  protected ready({ from, to, lines }: TransferState) {
    return from !== '' && to !== '' && from !== to && lines.length > 0;
  }
  protected absorb() {
    return {};
  }
  protected saved(document: Api.StockTransfer) {
    this.#onSaved(document);
  }
  protected send({ document, from, to, notes, lines }: TransferState) {
    const body = {
      fromWarehouseId: from,
      toWarehouseId: to,
      notes: notes.trim() || null,
      lines: lines.map(({ productId, packagingId, quantity }) => ({
        productId,
        packagingId,
        quantity,
      })),
    };
    return document
      ? this.#call(api.stockTransfers.update, {
          params: { id: document.id },
          body: { ...body, version: document.version },
        })
      : this.#call(api.stockTransfers.create, { body });
  }
}

type TransferLine = Api.StockTransfer['lines'][number];
const goodsOf = (line: TransferLine) => ({
  productId: line.productId,
  sku: line.sku,
  nameFr: line.nameFr,
  nameAr: line.nameAr,
  packagingId: line.packagingId,
  packFr: line.packagingNameFr,
  packAr: line.packagingNameAr,
  packQuantity: line.baseQuantityPerPackaging,
  quantity: line.packagingQuantity,
});

function TransferScreen({
  id,
  isNew,
  onBorn,
}: {
  id: string;
  isNew: boolean;
  onBorn: (id: string) => void;
}) {
  const { can } = useSession();
  const [, navigate] = useLocation();
  const cache = useQueryClient();
  const blank = id === 'new';
  const query = useApi(api.stockTransfers.get, { params: { id } }, { enabled: !blank });
  const document = blank ? undefined : query.data;
  if (isNew ? document?.status === undefined || document.status === 'DRAFT' : false) {
    return (
      <TransferEditor
        start={null}
        onCreated={(created) => {
          cache.setQueryData(
            keyOf(api.stockTransfers.get, { params: { id: created.id } }),
            created,
          );
          onBorn(created.id);
          navigate(`${TRANSFERS}/${created.id}`, { replace: true });
        }}
      />
    );
  }
  if (document?.status === 'DRAFT' && can(api.stockTransfers.update))
    return <TransferEditor start={document} />;
  if (document) return <TransferView key={document.version} document={document} />;
  return (
    <div className="flex-1 bg-sheet">
      <LoadingLine active={query.isFetching} />
      {query.error && <ErrorNotice className="m-5" error={query.error} />}
    </div>
  );
}

function TransferEditor({
  start,
  onCreated,
}: {
  start: Api.StockTransfer | null;
  onCreated?: (document: Api.StockTransfer) => void;
}) {
  const t = useT();
  const toast = useToast();
  const cache = useQueryClient();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const depotName = useDepotName();
  // A van is loaded and emptied by its tour.
  const warehouses = useWarehouses().filter((item) => item.kind !== 'VAN');
  const [store] = useState(() => {
    let known = start !== null;
    return new TransferStore(call, start, (document) => {
      cache.setQueryData(keyOf(api.stockTransfers.get, { params: { id: document.id } }), document);
      if (known) return;
      known = true;
      onCreated?.(document);
    });
  });
  const state = useAutosave(store);
  const { lines, to } = state;
  const from = state.from || (warehouses.find((item) => item.isDefault)?.id ?? '');
  const entry = useRef<HTMLInputElement>(null);
  const { container, focusCell } = useCellFocus();
  const nextUnit = useNextUnit();
  const [asking, setAsking] = useState(false);
  const [tried, setTried] = useState(false);
  const [refusal, setRefusal] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const set = (change: Parameters<TransferStore['change']>[0]) => {
    setRefusal(null);
    store.change({ from, ...change });
  };
  const put = (hit: Api.ProductHit, packagingId?: string, scanned = false) => {
    const line = lineOf(hit, packagingId);
    if (!line) return undefined;
    const twin = store
      .snapshot()
      .lines.find(
        (item) => item.productId === line.productId && item.packagingId === line.packagingId,
      );
    if (twin) {
      if (!scanned) {
        focusCell(twin.key, 'quantity');
        return undefined;
      }
      const quantity = add(twin.quantity, '1');
      store.edit(twin.key, { quantity });
      return quantity;
    }
    set({ lines: [...store.snapshot().lines, line] });
    if (!scanned) focusCell(line.key, 'quantity');
    return undefined;
  };
  useGoodsScan((hit, packagingId) => put(hit, packagingId, true));
  const leave = () => {
    navigate(TRANSFERS);
  };
  useShortcuts([{ combo: 'Escape', label: t('action.close'), run: leave }]);
  const discard = useAction(api.stockTransfers.discard, {
    refresh: [api.stockTransfers.list],
    onDone: leave,
  });

  const ship = async () => {
    setTried(true);
    if (window.document.activeElement instanceof HTMLElement) window.document.activeElement.blur();
    if (container.current?.querySelector('[aria-invalid="true"]') || !to || to === from) return;
    if (store.snapshot().lines.length === 0) {
      entry.current?.focus();
      return;
    }
    setBusy(true);
    try {
      const saved = await store.flush();
      if (!saved) return;
      const shipped = await call(api.stockTransfers.ship, {
        params: { id: saved.id },
        body: { version: saved.version },
      });
      toast(t('transfer.shipped', { number: shipped.number ?? '' }));
      await Promise.all(
        MOVED.map((endpoint) => cache.invalidateQueries({ queryKey: keyOf(endpoint) })),
      );
      leave();
    } catch (error) {
      setRefusal(error);
    } finally {
      setBusy(false);
    }
  };
  const columns: EntryColumn<GoodsLine>[] = [
    ...useGoodsColumns<GoodsLine>((row) => {
      void nextUnit(row.productId, row.packagingId).then((pack) => {
        if (pack) store.edit(row.key, packFields(pack));
      });
    }),
    {
      key: 'quantity',
      header: t('column.quantity'),
      share: 1,
      figure: true,
      cell: (row) => <Quantity value={row.quantity} className="font-semibold" />,
      edit: figureCell<GoodsLine>({
        label: (row) => t('line.quantityOf', { product: row.sku }),
        value: (row) => row.quantity,
        accept: isPositive,
        onChange: (row, quantity) => {
          store.edit(row.key, { quantity });
        },
      }),
    },
    {
      key: 'pieces',
      header: t('transfer.pieces'),
      share: 1,
      figure: true,
      cell: (row) => (
        <Quantity value={multiply(row.quantity, row.packQuantity)} className="text-ink2" />
      ),
    },
  ];
  const short = new Set(
    (refusal && typeof refusal === 'object' && 'problem' in refusal
      ? ((refusal.problem as { fields?: { path: string }[] }).fields ?? [])
      : []
    ).map(({ path }) => path.replace(/^products\./, '')),
  );
  const { document } = state;
  return (
    <div className="flex flex-1 flex-col bg-sheet">
      <div className="px-5 pt-5 pb-4">
        <h1 className="text-title">{t('transfer.title')}</h1>
        <p className="mt-1 text-ink2">
          {t(state.pending && lines.length > 0 ? 'transfer.saving' : 'transfer.hint')}
        </p>
        <div className="mt-4 grid gap-4 sm:grid-cols-[1fr_1fr_1.6fr]">
          <SelectField
            label={t('transfer.from')}
            value={from}
            options={warehouses
              .filter((item) => item.canIssue)
              .map((item) => ({ value: item.id, label: depotName(item.id) }))}
            onChange={(value) => {
              set({ from: value });
            }}
          />
          <SelectField
            label={t('transfer.to')}
            placeholder={t('product.choose')}
            value={to}
            error={
              to !== '' && to === from
                ? t('transfer.same')
                : tried && to === ''
                  ? t('field.required')
                  : undefined
            }
            options={warehouses
              .filter((item) => item.id !== from)
              .map((item) => ({ value: item.id, label: depotName(item.id) }))}
            onChange={(value) => {
              set({ to: value });
              if (lines.length === 0) entry.current?.focus();
            }}
          />
          <TextField
            label={t('count.notes')}
            optional
            maxLength={2000}
            value={state.notes}
            onChange={(event) => {
              set({ notes: event.target.value });
            }}
          />
        </div>
      </div>
      {(state.error ?? refusal) != null && <ErrorNotice error={state.error ?? refusal} />}
      <EntryGrid
        label={t('transfer.title')}
        columns={columns}
        rows={lines}
        rowKey={(row) => row.key}
        rowTone={(row) => (short.has(row.productId) ? 'bad' : undefined)}
        container={container}
        minWidth={720}
        onRemove={(row) => {
          set({ lines: lines.filter((line) => line.key !== row.key) });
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
      {document && can(api.stockTransfers.discard) && (
        <div className="mt-auto px-5 py-2">
          <Button
            variant="quiet"
            className="text-[13px]"
            onClick={() => {
              setAsking(true);
            }}
          >
            {t('transfer.discard')}
          </Button>
        </div>
      )}
      <PrimaryAction busy={busy} onRun={() => void ship()}>
        {t('transfer.ship')}
      </PrimaryAction>
      {asking && document && (
        <ConfirmDialog
          danger
          title={t('transfer.discard')}
          confirm={t('transfer.discard')}
          error={discard.error}
          busy={discard.isPending}
          onConfirm={() => {
            void store.flush().then((saved) => {
              discard.mutate({
                params: { id: document.id },
                body: { version: (saved ?? document).version },
              });
            });
          }}
          onClose={() => {
            setAsking(false);
          }}
        >
          <p>{t('transfer.discardText')}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

interface ReceiveRow extends GoodsLine, LotFields {
  readonly line: TransferLine;
  /** Still on the road, in base units. */
  readonly left: string;
}

/** Goods on the road, and what of them has arrived. */
function TransferView({ document }: { document: Api.StockTransfer }) {
  const t = useT();
  const toast = useToast();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const depotName = useDepotName();
  const { container } = useCellFocus();
  const [arrived, setArrived] = useState<ReadonlyMap<string, string>>(new Map());
  const [asking, setAsking] = useState(false);
  const onRoad = document.status === 'IN_TRANSIT' || document.status === 'PARTIALLY_RECEIVED';
  const mayReceive = onRoad && can(api.stockTransfers.receive);
  useShortcuts([
    {
      combo: 'Escape',
      label: t('action.close'),
      run: () => {
        navigate(TRANSFERS);
      },
    },
  ]);
  const receive = useAction(api.stockTransfers.receive, {
    refresh: MOVED,
    onDone: () => {
      setAsking(false);
      toast(t('transfer.received'));
    },
  });
  const rows = document.lines.map((line): ReceiveRow => ({
    key: line.id,
    ...goodsOf(line),
    line,
    left: subtract(line.quantity, line.receivedQuantity),
    lotNumber: line.lot?.lotNumber,
    expiryDate: line.lot?.expiryDate,
  }));
  const now = (row: ReceiveRow) => arrived.get(row.key) ?? row.left;
  const short = rows.filter((row) => compare(now(row), row.left) < 0);
  const run = (close: boolean, reason?: string) => {
    receive.mutate({
      params: { id: document.id },
      body: {
        version: document.version,
        close,
        lines: rows.map((row) => ({
          lineId: row.key,
          quantity: now(row),
          ...(close && reason && compare(now(row), row.left) < 0
            ? { discrepancyReason: reason }
            : {}),
        })),
      },
    });
  };
  // Chosen when the truck was loaded: one line for each lot.
  const lots = useLotColumns<ReceiveRow>();
  const columns: EntryColumn<ReceiveRow>[] = [
    ...useGoodsColumns<ReceiveRow>(),
    ...lots,
    {
      key: 'sent',
      header: t('transfer.sent'),
      share: 1,
      figure: true,
      cell: (row) => <Quantity value={row.line.quantity} />,
    },
    {
      key: 'got',
      header: t('transfer.got'),
      share: 1,
      figure: true,
      cell: (row) => <Quantity value={row.line.receivedQuantity} />,
    },
    ...(mayReceive
      ? [
          {
            key: 'now',
            header: t('transfer.now'),
            share: 1.1,
            figure: true,
            cell: (row: ReceiveRow) => <Quantity value={now(row)} className="font-semibold" />,
            edit: figureCell<ReceiveRow>({
              label: (row) => t('transfer.nowOf', { product: row.sku }),
              value: now,
              accept: (figure) => !isNegative(figure),
              onChange: (row, figure) => {
                // More than what left cannot arrive.
                const most = compare(figure, row.left) > 0 ? row.left : figure;
                if (most !== figure)
                  toast(t('transfer.most', { quantity: typing(row.left) }), 'bad');
                setArrived((current) => new Map(current).set(row.key, most));
              },
            }),
          },
        ]
      : []),
  ];
  const reasons = rows.filter(({ line }) => line.discrepancyReason);
  return (
    <div className="flex flex-1 flex-col bg-sheet">
      <div className="px-5 pt-5 pb-4">
        <h1 className="text-title">
          {t('transfer.title')} {document.number && <Figure>{document.number}</Figure>}
        </h1>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-ink2">
          <Chip tone={TONES[document.status]}>{t(`transfer.${document.status}`)}</Chip>
          <span>
            {t('transfer.route', {
              from: depotName(document.fromWarehouseId),
              to: depotName(document.toWarehouseId),
            })}
          </span>
        </p>
        <p className="mt-1 text-label text-ink2">
          {document.shippedAt && (
            <>
              {t('transfer.leftAt')} <InstantText value={document.shippedAt} />
              {document.shippedBy && (
                <>
                  , <bdi>{document.shippedBy}</bdi>
                </>
              )}
            </>
          )}
          {document.receivedAt && (
            <>
              . {t('transfer.arrivedAt')} <InstantText value={document.receivedAt} />
              {document.receivedBy && (
                <>
                  , <bdi>{document.receivedBy}</bdi>
                </>
              )}
            </>
          )}
        </p>
        {document.notes && <p className="mt-2">{document.notes}</p>}
      </div>
      {receive.error && !asking && <ErrorNotice error={receive.error} />}
      <EntryGrid
        label={t('transfer.title')}
        columns={columns}
        rows={rows}
        rowKey={(row) => row.key}
        rowTone={(row) => (mayReceive && short.includes(row) ? 'warn' : undefined)}
        container={container}
        minWidth={760}
      />
      {reasons.length > 0 && (
        <ul className="px-5 py-3 text-ink2">
          {reasons.map((row) => (
            <li key={row.key}>
              <Figure>{row.sku}</Figure>: <bdi>{row.line.discrepancyReason}</bdi>
            </li>
          ))}
        </ul>
      )}
      <PrintAction
        endpoint={api.prints.stockTransfer}
        id={document.id}
        papers={['A4', 'A5', 'THERMAL_80', 'THERMAL_58']}
      />
      {mayReceive && (
        <PrimaryAction
          busy={receive.isPending}
          onRun={() => {
            if (short.length > 0) setAsking(true);
            else run(false);
          }}
        >
          {t('transfer.receive')}
        </PrimaryAction>
      )}
      {asking && (
        <ShortDialog
          busy={receive.isPending}
          error={receive.error}
          onWait={() => {
            run(false);
          }}
          onClose={() => {
            setAsking(false);
          }}
          onLost={(reason) => {
            run(true, reason);
          }}
        />
      )}
    </div>
  );
}

/** Less arrived than left: the rest is either still coming, or gone. */
function ShortDialog({
  busy,
  error,
  onWait,
  onLost,
  onClose,
}: {
  busy: boolean;
  error: unknown;
  onWait: () => void;
  onLost: (reason: string) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [lost, setLost] = useState(false);
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const bad = lost && reason.trim().length < 3;
  return (
    <Dialog
      title={t('transfer.short')}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!lost) onWait();
        else if (!bad) onLost(reason.trim());
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={busy}>
            {t('transfer.receive')}
          </Button>
        </>
      }
    >
      {error != null && <ErrorNotice error={error} />}
      {([false, true] as const).map((value) => (
        <label key={String(value)} className="flex cursor-pointer gap-3">
          <input
            type="radio"
            name="rest"
            autoFocus={!value}
            className="mt-px size-[18px] accent-carbon"
            checked={lost === value}
            onChange={() => {
              setLost(value);
            }}
          />
          <span>
            {t(value ? 'transfer.lost' : 'transfer.later')}
            <span className="block text-label text-ink2">
              {t(value ? 'transfer.lostHint' : 'transfer.laterHint')}
            </span>
          </span>
        </label>
      ))}
      {lost && (
        <TextField
          autoFocus
          label={t('field.reason')}
          maxLength={500}
          value={reason}
          error={tried && bad ? t('field.tooShort', { min: 3 }) : undefined}
          onChange={(event) => {
            setReason(event.target.value);
          }}
        />
      )}
    </Dialog>
  );
}
