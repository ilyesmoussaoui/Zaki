import {
  Amount,
  Button,
  Chip,
  cx,
  DateText,
  Dialog,
  EmptyState,
  EntryGrid,
  ErrorNotice,
  Figure,
  Lanes,
  LoadingLine,
  Quantity,
  SelectField,
  TextField,
  useCellFocus,
  useShortcuts,
  useToast,
  type Column,
  type EntryColumn,
  type Tone,
} from '@zaki/ui';
import { api, type api as Api, type ResponseOf } from '@zaki/contracts';
import { parseDecimalInput } from '@zaki/i18n';
import { keyOf } from '@zaki/ui/data';
import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { call, useAction, useApi, useApiPages } from '../api.js';
import { add, isNegative, isZero, multiply, subtract, typing } from '../decimal.js';
import { useFollowsLots, useLotColumns, type LotFields } from '../lots/columns.js';
import { useGoodsScan } from '../pickers/index.js';
import { useSession } from '../session.js';
import { useAllPages } from '../shared/all-pages.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useWarehouses } from './use-warehouses.js';
import { FoundLotDialog } from './found-lot.js';
import { useT } from './messages.js';
import { inPacks } from './packs.js';

const COUNTS = '/stock/counts';
type Count = ResponseOf<typeof api.inventoryCounts.get>;
type Status = Count['status'];
const TONES: Record<Status, Tone> = {
  DRAFT: 'mute',
  COUNTING: 'sel',
  REVIEW: 'warn',
  VALIDATED: 'ok',
  DISCARDED: 'mute',
};

export function Counts() {
  const [, params] = useRoute(`${COUNTS}/:id`);
  return params ? <CountScreen key={params.id} id={params.id} /> : <CountList />;
}

function CountList() {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const warehouses = useWarehouses();
  const [creating, setCreating] = useState(false);
  const list = useApiPages(api.inventoryCounts.list, { query: {} });
  const columns: Column<Count>[] = [
    {
      key: 'date',
      header: t('count.date'),
      share: 1,
      cell: (row) => <DateText value={row.countDate} />,
    },
    {
      key: 'number',
      header: t('count.number'),
      share: 1.3,
      cell: (row) => (row.number ? <Figure>{row.number}</Figure> : null),
    },
    {
      key: 'depot',
      header: t('column.warehouse'),
      share: 1.7,
      cell: (row) => {
        const depot = warehouses.find(({ id }) => id === row.warehouseId);
        return depot && name(depot.name, depot.nameAr);
      },
    },
    {
      key: 'notes',
      header: t('count.notes'),
      share: 2.4,
      cell: (row) => row.notes ?? t(row.isPartial ? 'count.partial' : 'count.full'),
    },
    {
      key: 'state',
      header: t('list.state'),
      share: 1.3,
      cell: (row) => <Chip tone={TONES[row.status]}>{t(`count.${row.status}`)}</Chip>,
    },
    {
      key: 'progress',
      header: t('count.progress'),
      share: 1,
      figure: true,
      cell: (row) => (
        <Figure>
          {row.countedCount} / {row.lineCount}
        </Figure>
      ),
    },
  ];
  return (
    <LedgerPage title={t('page.stock.counts')} hint={t('count.hint')}>
      <PagedTable
        pages={list}
        label={t('page.stock.counts')}
        columns={columns}
        rowKey={(row) => row.id}
        rowHref={(row) => `${COUNTS}/${row.id}`}
        empty={<EmptyState title={t('count.none')}>{t('count.noneHint')}</EmptyState>}
      />
      {can(api.inventoryCounts.create) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            setCreating(true);
          }}
        >
          {t('count.new')}
        </PrimaryAction>
      )}
      {creating && (
        <NewCountDialog
          onClose={() => {
            setCreating(false);
          }}
        />
      )}
    </LedgerPage>
  );
}

function NewCountDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const name = useNames();
  const [, navigate] = useLocation();
  const warehouses = useWarehouses();
  const families = useApi(api.productFamilies.list, {});
  const [depot, setDepot] = useState('');
  const [familyId, setFamilyId] = useState('');
  const [notes, setNotes] = useState('');
  const warehouseId = depot || (warehouses.find((item) => item.isDefault) ?? warehouses[0])?.id;
  const create = useAction(api.inventoryCounts.create, {
    refresh: [api.inventoryCounts.list],
    onDone: ({ id }) => {
      navigate(`${COUNTS}/${id}`);
    },
  });
  return (
    <Dialog
      title={t('count.new')}
      onClose={onClose}
      onSubmit={() => {
        if (!warehouseId) return;
        create.mutate({
          body: {
            warehouseId,
            ...(notes.trim() ? { notes: notes.trim() } : {}),
            ...(familyId ? { only: { familyId } } : {}),
          },
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={create.isPending}>
            {t('count.open')}
          </Button>
        </>
      }
    >
      {create.error && <ErrorNotice error={create.error} />}
      <p>{t('count.newHint')}</p>
      {warehouses.length > 1 && (
        <SelectField
          label={t('column.warehouse')}
          value={warehouseId ?? ''}
          options={warehouses.map((item) => ({
            value: item.id,
            label: name(item.name, item.nameAr),
          }))}
          onChange={setDepot}
        />
      )}
      <SelectField
        label={t('count.what')}
        value={familyId}
        options={[
          { value: '', label: t('count.everything') },
          ...(families.data?.items.map((item) => ({
            value: item.id,
            label: name(item.nameFr, item.nameAr),
          })) ?? []),
        ]}
        onChange={setFamilyId}
      />
      <TextField
        label={t('count.notes')}
        optional
        maxLength={2000}
        value={notes}
        onChange={(event) => {
          setNotes(event.target.value);
        }}
      />
    </Dialog>
  );
}

type SheetLine = Api.InventoryCountLine &
  LotFields & {
    pack: Api.Packaging | undefined;
    base: Api.Packaging | undefined;
  };
type Show = 'all' | 'missing' | 'different';

function CountScreen({ id }: { id: string }) {
  const count = useApi(api.inventoryCounts.get, { params: { id } });
  const lines = useAllPages(api.inventoryCounts.lines, { params: { id }, query: { show: 'all' } });
  const products = useAllPages(api.products.list, { query: {} });
  const sheet = useMemo(() => {
    const packs = new Map(products.data?.map((item) => [item.id, item.packagings]));
    return lines.data?.map((line): SheetLine => {
      const known = packs.get(line.productId) ?? [];
      const [base] = known;
      const pack = known.find((item) => item.isSalesDefault);
      return {
        ...line,
        base,
        pack: pack === base ? undefined : pack,
        lotNumber: line.lot?.lotNumber,
        expiryDate: line.lot?.expiryDate,
      };
    });
  }, [lines.data, products.data]);
  const failed = count.error ?? lines.error ?? products.error;
  if (count.data && sheet && products.data) return <CountSheet count={count.data} lines={sheet} />;
  return (
    <div className="flex-1 bg-sheet">
      <LoadingLine active={!failed} />
      {failed && <ErrorNotice className="m-5" error={failed} />}
    </div>
  );
}

/** Two fields per product, the way people count: whole cartons, then loose pieces. */
function CountSheet({ count, lines }: { count: Count; lines: readonly SheetLine[] }) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const cache = useQueryClient();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const warehouses = useWarehouses();
  const [show, setShow] = useState<Show>('all');
  const [asking, setAsking] = useState<'validate' | 'discard' | 'lot' | null>(null);
  // What was typed is shown at once; the server adds it up and stays the one that counts.
  const [typed, setTyped] = useState<ReadonlyMap<string, string>>(new Map());
  const [failure, setFailure] = useState<unknown>(null);
  const { container, focusCell } = useCellFocus();
  const open = count.status === 'COUNTING' || count.status === 'DRAFT' || count.status === 'REVIEW';
  const mayCount = open && can(api.inventoryCounts.saveLines);
  const lots = useFollowsLots();
  const depot = warehouses.find(({ id }) => id === count.warehouseId);
  const back = () => {
    navigate(COUNTS);
  };
  const REFRESH = [
    api.inventoryCounts.list,
    api.inventoryCounts.get,
    api.inventoryCounts.lines,
    api.stock.levels,
    api.stock.movements,
    api.products.search,
  ];
  const validate = useAction(api.inventoryCounts.validate, {
    refresh: REFRESH,
    onDone: ({ number }) => {
      setAsking(null);
      toast(t('count.done', { number: number ?? '' }));
    },
  });
  const discard = useAction(api.inventoryCounts.discard, { refresh: REFRESH, onDone: back });

  const rows = lines.map((line) => {
    const mine = typed.get(line.id);
    if (mine === undefined) return line;
    return {
      ...line,
      countedQuantity: mine,
      difference: line.expectedQuantity === null ? null : subtract(mine, line.expectedQuantity),
      differenceValue: null,
    };
  });
  const isDone = (row: SheetLine) => row.countedQuantity !== null;
  const differs = (row: SheetLine) => row.difference !== null && !isZero(row.difference);
  const shown = rows.filter(
    (row) => show === 'all' || (show === 'missing' ? !isDone(row) : differs(row)),
  );
  const done = rows.filter(isDone).length;

  const partsOf = (row: SheetLine) => {
    if (row.countedQuantity === null) return { packs: null, rest: null };
    const split = inPacks(row.countedQuantity, row.pack);
    return split ?? { packs: null, rest: row.countedQuantity };
  };
  const save = (row: SheetLine, part: 'packs' | 'rest', figure: string) => {
    const { base, pack } = row;
    if (!base) return;
    const parts = { ...partsOf(row), [part]: figure };
    const packs = parts.packs ?? '0';
    const rest = parts.rest ?? '0';
    const total = add(pack ? multiply(packs, pack.baseQuantity) : '0', rest);
    setTyped((current) => new Map(current).set(row.id, total));
    setFailure(null);
    call(api.inventoryCounts.saveLines, {
      params: { id: count.id },
      body: {
        lines: [
          {
            productId: row.productId,
            ...(row.lot ? { lotId: row.lot.lotId } : {}),
            counted: [
              ...(pack ? [{ packagingId: pack.id, quantity: packs }] : []),
              { packagingId: base.id, quantity: rest },
            ],
          },
        ],
      },
    }).then(
      (summary) => {
        cache.setQueryData(keyOf(api.inventoryCounts.get, { params: { id: count.id } }), summary);
      },
      (error: unknown) => {
        // The figure goes back to what the server has: nobody must think it was kept.
        setTyped((current) => {
          const kept = new Map(current);
          kept.delete(row.id);
          return kept;
        });
        setFailure(error);
      },
    );
  };
  useGoodsScan(
    (product) => {
      setShow('all');
      const row = rows.find((item) => item.productId === product.id);
      if (row) focusCell(row.id, row.pack ? 'packs' : 'rest');
      else toast(t('count.notOnSheet', { product: product.sku }), 'bad');
      return undefined;
    },
    { enabled: mayCount },
  );
  useShortcuts([{ combo: 'Escape', label: t('action.close'), run: back }]);

  const what = (row: SheetLine) => (row.lot ? `${row.sku}, ${row.lot.lotNumber}` : row.sku);
  const lotColumns = useLotColumns<SheetLine>();
  const cell = (part: 'packs' | 'rest'): NonNullable<EntryColumn<SheetLine>['edit']> => ({
    label: (row) => t(part === 'packs' ? 'count.packsOf' : 'count.restOf', { product: what(row) }),
    value: (row) => typing(partsOf(row)[part]),
    enabled: (row) => part === 'rest' || row.pack !== undefined,
    commit: (row, text) => {
      if (text.trim() === '') return true;
      const figure = parseDecimalInput(text);
      if (figure === null || isNegative(figure)) return false;
      if (figure !== partsOf(row)[part]) save(row, part, figure);
      return true;
    },
  });
  const blind = lines.every((line) => line.expectedQuantity === null);
  const columns: EntryColumn<SheetLine>[] = [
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
      cell: (row) => <bdi>{name(row.nameFr, row.nameAr)}</bdi>,
    },
    ...lotColumns,
    {
      key: 'pack',
      header: t('column.unit'),
      share: 1.3,
      cell: (row) =>
        row.pack && (
          <span className="flex gap-1">
            {name(row.pack.nameFr, row.pack.nameAr)}
            <Figure className="text-ink2">× {typing(row.pack.baseQuantity)}</Figure>
          </span>
        ),
    },
    {
      key: 'packs',
      header: t('count.packs'),
      share: 1.1,
      figure: true,
      cell: (row) => {
        const { packs } = partsOf(row);
        return packs !== null && <Quantity value={packs} className="font-semibold" />;
      },
      ...(mayCount ? { edit: cell('packs') } : {}),
    },
    {
      key: 'rest',
      header: t('count.rest'),
      share: 1.1,
      figure: true,
      cell: (row) => {
        const { rest } = partsOf(row);
        return rest !== null && <Quantity value={rest} className="font-semibold" />;
      },
      ...(mayCount ? { edit: cell('rest') } : {}),
    },
    ...(blind
      ? []
      : [
          {
            key: 'expected',
            header: t('count.expected'),
            share: 1.1,
            figure: true,
            cell: (row: SheetLine) =>
              row.expectedQuantity && <Quantity value={row.expectedQuantity} />,
          },
          {
            key: 'difference',
            header: t('count.difference'),
            share: 1.1,
            figure: true,
            cell: (row: SheetLine) =>
              row.difference !== null && (
                <Quantity
                  value={row.difference}
                  className={cx(
                    isNegative(row.difference)
                      ? 'font-semibold text-stamp'
                      : isZero(row.difference)
                        ? 'text-ink3'
                        : 'font-semibold text-ok',
                  )}
                />
              ),
          },
          {
            key: 'value',
            header: t('levels.value'),
            share: 1.3,
            figure: true,
            cell: (row: SheetLine) =>
              row.differenceValue !== null &&
              !isZero(row.differenceValue) && <Amount value={row.differenceValue} />,
          },
        ]),
  ];
  const missing = rows.length - done;
  return (
    <div className="flex flex-1 flex-col bg-sheet">
      <div className="flex flex-wrap items-end justify-between gap-4 px-5 pt-5 pb-4">
        <div>
          <h1 className="text-title">
            {t(count.isPartial ? 'count.titlePartial' : 'count.title')}{' '}
            {count.number && <Figure>{count.number}</Figure>}
          </h1>
          <p className="mt-1 flex items-center gap-2 text-ink2">
            <Chip tone={TONES[count.status]}>{t(`count.${count.status}`)}</Chip>
            {depot && name(depot.name, depot.nameAr)}, <DateText value={count.countDate} />
            {count.notes && <bdi>{count.notes}</bdi>}
          </p>
        </div>
        <div className="flex gap-5">
          {mayCount && lots && (
            <Button
              variant="quiet"
              onClick={() => {
                setAsking('lot');
              }}
            >
              {t('count.newLot')}
            </Button>
          )}
          {open && can(api.inventoryCounts.discard) && (
            <Button
              variant="quiet"
              onClick={() => {
                setAsking('discard');
              }}
            >
              {t('count.discard')}
            </Button>
          )}
        </div>
      </div>
      <Lanes<Show>
        label={t('count.show')}
        value={show}
        onChange={setShow}
        lanes={[
          { key: 'all', label: t('count.all'), count: rows.length },
          { key: 'missing', label: t('count.missing'), count: missing },
          { key: 'different', label: t('count.different'), count: rows.filter(differs).length },
        ]}
      />
      {failure !== null && <ErrorNotice error={failure} />}
      <EntryGrid
        label={t('count.title')}
        columns={columns}
        rows={shown}
        rowKey={(row) => row.id}
        rowTone={(row) => (differs(row) ? 'warn' : isDone(row) ? 'ok' : undefined)}
        container={container}
        minWidth={lots ? 1080 : 900}
      />
      {shown.length === 0 && (
        <p className="px-5 py-4 text-ink2">
          {t(show === 'missing' ? 'count.allCounted' : 'count.noDifference')}
        </p>
      )}
      {open && can(api.inventoryCounts.validate) && (
        <PrimaryAction
          busy={validate.isPending}
          onRun={() => {
            if (missing > 0 && !count.isPartial) {
              setShow('missing');
              toast(t('count.stillMissing', { count: missing }), 'bad');
            } else setAsking('validate');
          }}
        >
          {t('count.validate')}
        </PrimaryAction>
      )}
      {asking === 'lot' && (
        <FoundLotDialog
          countId={count.id}
          onClose={() => {
            setAsking(null);
          }}
        />
      )}
      {asking === 'validate' && (
        <ConfirmDialog
          title={t('count.validate')}
          confirm={t('count.validate')}
          error={validate.error}
          busy={validate.isPending}
          onConfirm={() => {
            validate.mutate({ params: { id: count.id }, body: { version: count.version } });
          }}
          onClose={() => {
            setAsking(null);
          }}
        >
          <p>{t('count.validateText', { count: rows.filter(differs).length })}</p>
        </ConfirmDialog>
      )}
      {asking === 'discard' && (
        <ConfirmDialog
          danger
          title={t('count.discard')}
          confirm={t('count.discard')}
          error={discard.error}
          busy={discard.isPending}
          onConfirm={() => {
            discard.mutate({ params: { id: count.id }, body: { version: count.version } });
          }}
          onClose={() => {
            setAsking(null);
          }}
        >
          <p>{t('count.discardText')}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
