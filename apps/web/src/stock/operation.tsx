import {
  Amount,
  EntryGrid,
  ErrorNotice,
  Quantity,
  Segmented,
  SelectField,
  TextField,
  useCellFocus,
  useShortcuts,
  useToast,
  type EntryColumn,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { useAction } from '../api.js';
import { add, isNegative, isPositive, isZero } from '../decimal.js';
import {
  NO_LOT,
  useFollowsLots,
  useKnownLot,
  useLotColumns,
  type LotFields,
} from '../lots/columns.js';
import { GoodsEntry, useGoodsScan } from '../pickers/index.js';
import { useNames } from '../shared/names.js';
import { useNextUnit } from '../shared/units.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { figureCell, lineOf, packFields, useGoodsColumns, type GoodsLine } from './goods.js';
import { useT } from './messages.js';
import { LEVELS } from './paths.js';
import { useWarehouses } from './use-warehouses.js';

type Kind = 'ADJUSTMENT' | 'LOSS' | 'OPENING';
interface Row extends GoodsLine, LotFields {
  readonly tracksLots: boolean;
  /** An existing lot, found by its number. */
  readonly lotId?: string | undefined;
  readonly unitCost: string | null;
}
const SHORTEST_REASON = 5;

/** Stock corrected by hand: validated at once, with a reason, and never edited afterwards. */
export function OperationSheet() {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const [, navigate] = useLocation();
  const warehouses = useWarehouses();
  const [kind, setKind] = useState<Kind>('ADJUSTMENT');
  const [chosenDepot, setDepot] = useState('');
  const [reason, setReason] = useState('');
  const [rows, setRows] = useState<readonly Row[]>([]);
  const [tried, setTried] = useState(false);
  const entry = useRef<HTMLInputElement>(null);
  const { container, focusCell } = useCellFocus();
  const nextUnit = useNextUnit();
  const lots = useFollowsLots();
  const knownLot = useKnownLot();
  const warehouseId =
    chosenDepot || (warehouses.find((item) => item.isDefault) ?? warehouses[0])?.id || '';
  const leave = () => {
    navigate(LEVELS);
  };
  useShortcuts([{ combo: 'Escape', label: t('action.close'), run: leave }]);
  const create = useAction(api.stockOperations.create, {
    refresh: [
      ...[api.stock.levels, api.stock.movements, api.products.search],
      ...[api.lots.list, api.lots.expiring, api.lots.trace],
    ],
    onDone: ({ number }) => {
      toast(t('operation.done', { number: number ?? '' }));
      leave();
    },
  });

  const edit = (row: Row, change: Partial<Row>) => {
    setRows((current) =>
      current.map((item) => (item.key === row.key ? { ...item, ...change } : item)),
    );
  };
  const put = (hit: Api.ProductHit, packagingId?: string, scanned = false) => {
    const line = lineOf(hit, packagingId);
    if (!line) return undefined;
    const twin = rows.find(
      (row) => row.productId === line.productId && row.packagingId === line.packagingId,
    );
    if (twin) {
      if (!scanned) {
        focusCell(twin.key, 'quantity');
        return undefined;
      }
      const quantity = add(twin.quantity, '1');
      edit(twin, { quantity });
      return quantity;
    }
    setRows((current) => [
      ...current,
      { ...line, unitCost: null, tracksLots: hit.tracksLots ?? false, ...(lots ? NO_LOT : {}) },
    ]);
    if (!scanned) focusCell(line.key, 'quantity');
    return undefined;
  };
  useGoodsScan((hit, packagingId) => put(hit, packagingId, true));

  const costly = (row: Row) =>
    kind === 'OPENING' || (kind === 'ADJUSTMENT' && isPositive(row.quantity));
  const wrong = (row: Row) =>
    isZero(row.quantity) || (kind !== 'ADJUSTMENT' && isNegative(row.quantity));
  const goods = useGoodsColumns<Row>((row) => {
    void nextUnit(row.productId, row.packagingId).then((pack) => {
      if (pack) edit(row, { ...packFields(pack), unitCost: null });
    });
  });
  const lotColumns = useLotColumns<Row>({
    nameOf: (row) => row.sku,
    enabled: (row) => row.tracksLots,
    dated: costly,
    onLot: (row, lotNumber) => {
      edit(row, { ...NO_LOT, lotNumber, lotId: undefined });
      if (lotNumber === null) return;
      void knownLot(row.productId, lotNumber).then(
        (known) => {
          if (!known) return;
          const { id: lotId, productionDate, expiryDate } = known;
          setRows((current) =>
            current.map((item) =>
              item.key === row.key && item.lotNumber === lotNumber
                ? { ...item, lotId, productionDate, expiryDate }
                : item,
            ),
          );
        },
        // The server still has its say.
        () => undefined,
      );
    },
    onExpiry: (row, expiryDate) => {
      edit(row, { expiryDate, lotId: undefined });
    },
  });
  const costCell = figureCell<Row>({
    label: (row) => t('operation.costOf', { product: row.sku }),
    value: (row) => row.unitCost,
    accept: isPositive,
    onChange: (row, unitCost) => {
      edit(row, { unitCost });
    },
  });
  const columns: EntryColumn<Row>[] = [
    ...goods,
    {
      key: 'quantity',
      header: t(kind === 'ADJUSTMENT' ? 'operation.signed' : 'column.quantity'),
      share: 1.1,
      figure: true,
      cell: (row) => <Quantity value={row.quantity} className="font-semibold" />,
      edit: figureCell<Row>({
        label: (row) => t('line.quantityOf', { product: row.sku }),
        value: (row) => row.quantity,
        accept: (figure) => !isZero(figure) && (kind === 'ADJUSTMENT' || isPositive(figure)),
        onChange: (row, quantity) => {
          edit(row, { quantity });
        },
      }),
    },
    ...lotColumns,
    ...(kind === 'LOSS'
      ? []
      : [
          {
            key: 'cost',
            header: t('operation.cost'),
            share: 1.3,
            figure: true,
            cell: (row: Row) => row.unitCost && <Amount value={row.unitCost} />,
            edit: {
              ...costCell,
              // It may stay empty for a correction: the average cost is then used.
              commit: (row: Row, typed: string) => {
                if (typed.trim() !== '') return costCell.commit(row, typed);
                edit(row, { unitCost: null });
                return true;
              },
              enabled: costly,
            },
          },
        ]),
  ];
  const badReason = reason.trim().length < SHORTEST_REASON;
  const run = () => {
    setTried(true);
    if (rows.length === 0) {
      entry.current?.focus();
      return;
    }
    const bad = rows.find(wrong);
    if (bad) {
      focusCell(bad.key, 'quantity');
      return;
    }
    const free = kind === 'OPENING' && rows.find((row) => row.unitCost === null);
    if (free) {
      focusCell(free.key, 'cost');
      toast(t('operation.needsCost', { product: free.sku }), 'bad');
      return;
    }
    const bare = lots && rows.find((row) => row.tracksLots && costly(row) && !row.lotNumber);
    if (bare) {
      focusCell(bare.key, 'lot');
      toast(t('operation.needsLot', { product: bare.sku }), 'bad');
      return;
    }
    const lost = rows.find((row) => !costly(row) && row.lotNumber && !row.lotId);
    if (lost) {
      focusCell(lost.key, 'lot');
      toast(t('operation.unknownLot', { product: lost.sku, lot: lost.lotNumber ?? '' }), 'bad');
      return;
    }
    if (badReason) return;
    create.mutate({
      body: {
        type: kind,
        warehouseId,
        reason: reason.trim(),
        lines: rows.map((row) => ({
          productId: row.productId,
          packagingId: row.packagingId,
          quantity: row.quantity,
          ...(row.unitCost !== null && costly(row) ? { unitCost: row.unitCost } : {}),
          // Without a number, goods going out leave first expired, first out.
          ...(row.lotId
            ? { lotId: row.lotId }
            : row.lotNumber
              ? { newLot: { lotNumber: row.lotNumber, expiryDate: row.expiryDate ?? null } }
              : {}),
        })),
      },
    });
  };
  return (
    <div className="flex flex-1 flex-col bg-sheet">
      <div className="px-5 pt-5 pb-4">
        <h1 className="text-title">{t('operation.new')}</h1>
        <p className="mt-1 text-ink2">{t(`operation.hint.${kind}`)}</p>
        <div className="mt-4 flex flex-wrap items-start gap-4">
          <div className="pt-[25px]">
            <Segmented<Kind>
              label={t('movement.type')}
              value={kind}
              options={(['ADJUSTMENT', 'LOSS', 'OPENING'] as const).map((value) => ({
                value,
                label: t(`movement.${value}`),
              }))}
              onChange={setKind}
            />
          </div>
          {warehouses.length > 1 && (
            <SelectField
              className="w-[220px]"
              label={t('column.warehouse')}
              value={warehouseId}
              options={warehouses.map((item) => ({
                value: item.id,
                label: name(item.name, item.nameAr),
              }))}
              onChange={setDepot}
            />
          )}
          <TextField
            className="min-w-[260px] flex-1"
            label={t('field.reason')}
            maxLength={500}
            value={reason}
            error={tried && badReason ? t('field.tooShort', { min: SHORTEST_REASON }) : undefined}
            onChange={(event) => {
              setReason(event.target.value);
            }}
          />
        </div>
      </div>
      {create.error && <ErrorNotice error={create.error} />}
      <EntryGrid
        label={t('operation.new')}
        columns={columns}
        rows={rows}
        rowKey={(row) => row.key}
        rowTone={(row) => (isNegative(row.quantity) || kind === 'LOSS' ? 'warn' : undefined)}
        container={container}
        minWidth={lots ? 940 : 720}
        onRemove={(row) => {
          setRows((current) => current.filter((item) => item.key !== row.key));
        }}
        onEnd={() => entry.current?.focus()}
        entry={
          <GoodsEntry
            count={rows.length}
            clientId={undefined}
            inputRef={entry}
            onChoose={(hit) => {
              put(hit);
            }}
          />
        }
      />
      <PrimaryAction busy={create.isPending} onRun={run}>
        {t('operation.run')}
      </PrimaryAction>
    </div>
  );
}
