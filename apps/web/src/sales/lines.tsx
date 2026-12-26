import {
  Amount,
  allows,
  Figure,
  INVOICE_COLUMNS,
  Quantity,
  Rate,
  type EntryColumn,
  type RowTone,
} from '@zaki/ui';
import { formatDate, parseDecimalInput } from '@zaki/i18n';
import { compare, isPositive, isZero, typing } from '../decimal.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import type { SalesLine } from './documents.js';
import { lacksPrice, type DraftLine } from './draft.js';
import { useT } from './messages.js';

/** One line of the paper: what was typed, and what the server made of it. */
export interface LineRow extends DraftLine {
  readonly figures: SalesLine | undefined;
  /** The figures belong to what is typed now. */
  readonly fresh: boolean;
}

export interface LineActions {
  update: (key: string, change: Partial<Omit<DraftLine, 'key'>>) => void;
  nextUnit: (line: DraftLine) => void;
  chooseWarehouse: (line: DraftLine) => void;
}

export function toneOf(row: LineRow): RowTone | undefined {
  if (lacksPrice(row)) return 'warn';
  const warnings = row.figures?.warnings ?? [];
  if (warnings.includes('BELOW_COST') || warnings.includes('LOT_EXPIRED')) return 'bad';
  if (warnings.includes('MARGIN_BELOW_MINIMUM') || warnings.includes('STOCK_SHORT')) return 'warn';
  return row.isFreeGoods ? 'ok' : undefined;
}

/** The columns of the grid. Without `actions` the paper is only read. */
export function useLineColumns({
  warehouses,
  movesStock,
  actions,
  shortages,
  showsRemaining = false,
}: {
  warehouses: ReadonlyMap<string, string>;
  /** A quote and an order take no goods out, so they have no lots to show. */
  movesStock: boolean;
  actions?: LineActions;
  /** Products that the server refused for lack of stock. */
  shortages?: ReadonlySet<string>;
  /** What is still to be delivered of an order. */
  showsRemaining?: boolean;
}): EntryColumn<LineRow>[] {
  const t = useT();
  const name = useNames();
  const { access } = useSession();
  const shows = (label: string) => {
    const column = INVOICE_COLUMNS.find((item) => item.label === label);
    return column !== undefined && allows(column, access);
  };
  const note = (row: LineRow) => {
    if (row.isFreeGoods) return <b className="font-semibold text-ok">{t('line.free')}</b>;
    // Warnings are for whoever can still act on them.
    if (!actions) return null;
    if (row.productId !== null && shortages?.has(row.productId))
      return <b className="font-semibold text-stamp">{t('line.stockShort')}</b>;
    if (lacksPrice(row)) return <b className="font-semibold text-warn">{t('line.noPrice')}</b>;
    const warnings = row.figures?.warnings ?? [];
    if (warnings.includes('LOT_EXPIRED'))
      return <b className="font-semibold text-stamp">{t('line.lotExpired')}</b>;
    if (warnings.includes('BELOW_COST'))
      return <b className="font-semibold text-stamp">{t('line.belowCost')}</b>;
    if (warnings.includes('MARGIN_BELOW_MINIMUM')) {
      const rate = row.figures?.marginRate;
      return (
        <b className="font-semibold text-warn">
          {t('line.margin')} {rate != null && <Rate value={rate} />}
        </b>
      );
    }
    if (warnings.includes('STOCK_SHORT'))
      return <b className="font-semibold text-warn">{t('line.stockShort')}</b>;
    if (warnings.includes('PRICE_OVERRIDDEN'))
      return <span className="text-ink2">{t('line.priceChanged')}</span>;
    return null;
  };
  const what = (row: LineRow) => row.sku ?? row.name;
  const stale = (row: LineRow) => (row.fresh ? '' : 'text-ink3');

  return [
    {
      key: 'number',
      header: t('line.number'),
      share: 0.75,
      cell: (_row, index) => <Figure className="text-ink3">{index + 1}</Figure>,
    },
    {
      key: 'reference',
      header: t('column.reference'),
      share: 1.3,
      cell: (row) => <Figure className="text-ink2">{row.sku ?? '–'}</Figure>,
    },
    {
      key: 'name',
      header: t('column.name'),
      share: 3.2,
      cell: (row) => (
        <span className="flex gap-2.5">
          <span className="truncate">{name(row.name, row.nameAr)}</span>
          <span className="shrink-0 text-[13px]">{note(row)}</span>
        </span>
      ),
    },
    ...(shows('column.lot') && movesStock
      ? [
          {
            key: 'lot',
            header: t('column.lot'),
            share: 2.05,
            cell: (row: LineRow) => {
              const [lot, ...others] = row.figures?.lots ?? [];
              if (!lot) return null;
              return (
                <Figure>
                  {lot.lotNumber}
                  {lot.expiryDate && (
                    <span className="text-ink2"> · {formatDate(lot.expiryDate).slice(3)}</span>
                  )}
                  {others.length > 0 && <span className="text-ink2"> +{others.length}</span>}
                </Figure>
              );
            },
          },
        ]
      : []),
    // With a single warehouse the column would repeat one word on every line.
    ...(shows('column.warehouse') && warehouses.size > 1
      ? [
          {
            key: 'warehouse',
            header: t('column.warehouse'),
            share: 0.95,
            cell: (row: LineRow) => (
              <bdi>{warehouses.get(row.warehouseId ?? row.figures?.warehouseId ?? '')}</bdi>
            ),
            ...(actions
              ? {
                  pick: {
                    label: (row: LineRow) => t('line.warehouseOf', { product: what(row) }),
                    open: actions.chooseWarehouse,
                    enabled: (row: LineRow) => row.productId !== null,
                  },
                }
              : {}),
          },
        ]
      : []),
    {
      key: 'unit',
      header: t('column.unit'),
      share: 1.5,
      cell: (row) =>
        row.packagingLabel && (
          <span className="flex gap-1">
            <span className="truncate">{name(row.packagingLabel, row.packagingLabelAr)}</span>
            {compare(row.unitFactor, '1') !== 0 && (
              <Figure className="text-ink2">× {typing(row.unitFactor)}</Figure>
            )}
          </span>
        ),
      ...(actions
        ? {
            pick: {
              label: (row: LineRow) => t('line.unitOf', { product: what(row) }),
              open: actions.nextUnit,
              enabled: (row: LineRow) => row.productId !== null && !row.bonusOf,
            },
          }
        : {}),
    },
    {
      key: 'quantity',
      header: t('column.quantity'),
      share: 0.8,
      figure: true,
      cell: (row) => <Quantity value={row.quantity} />,
      ...(actions
        ? {
            edit: {
              label: (row: LineRow) => t('line.quantityOf', { product: what(row) }),
              value: (row: LineRow) => typing(row.quantity),
              commit: (row: LineRow, typed: string) => {
                const quantity = parseDecimalInput(typed);
                if (quantity === null || !isPositive(quantity)) return false;
                actions.update(row.key, { quantity });
                return true;
              },
              numeric: true,
              enabled: (row: LineRow) => !row.bonusOf,
            },
          }
        : {}),
    },
    {
      key: 'pieces',
      header: t('line.pieces'),
      share: 0.9,
      figure: true,
      cell: (row) =>
        row.figures &&
        row.productId !== null && (
          <Quantity value={row.figures.baseQuantity} className={`text-ink2 ${stale(row)}`} />
        ),
    },
    ...(showsRemaining
      ? [
          {
            key: 'remaining',
            header: t('line.remaining'),
            share: 1,
            figure: true,
            cell: (row: LineRow) => {
              const left = row.figures?.remainingQuantity;
              return (
                row.productId !== null &&
                left !== undefined && (
                  <Quantity value={left} className={isPositive(left) ? 'text-ink' : 'text-ink3'} />
                )
              );
            },
          },
        ]
      : []),
    {
      key: 'price',
      header: t('column.price'),
      share: 1.3,
      figure: true,
      cell: (row) => {
        const price = row.unitPriceHt ?? row.figures?.unitPriceHt;
        return price !== undefined && <Amount value={price} />;
      },
      ...(actions
        ? {
            edit: {
              label: (row: LineRow) => t('line.priceOf', { product: what(row) }),
              value: (row: LineRow) => typing(row.unitPriceHt ?? row.figures?.unitPriceHt),
              commit: (row: LineRow, typed: string) => {
                // An emptied price goes back to the client's own.
                if (typed.trim() === '' && row.productId !== null) {
                  actions.update(row.key, { unitPriceHt: undefined });
                  return true;
                }
                const unitPriceHt = parseDecimalInput(typed);
                if (unitPriceHt === null || unitPriceHt.startsWith('-')) return false;
                actions.update(row.key, { unitPriceHt });
                return true;
              },
              numeric: true,
              enabled: (row: LineRow) => !row.isFreeGoods,
            },
          }
        : {}),
    },
    {
      key: 'discount',
      header: t('line.discount'),
      share: 0.95,
      figure: true,
      cell: (row) => {
        const rate = row.isFreeGoods ? '100' : (row.discountRate ?? row.figures?.discountRate);
        return rate !== undefined && !isZero(rate) && <Rate value={rate} />;
      },
      ...(actions
        ? {
            edit: {
              label: (row: LineRow) => t('line.discountOf', { product: what(row) }),
              value: (row: LineRow) =>
                typing(row.discountRate ?? row.figures?.discountRate).replace(/^0$/, ''),
              commit: (row: LineRow, typed: string) => {
                const text = typed.replace('%', '').trim();
                if (text === '') {
                  actions.update(row.key, { discountRate: undefined });
                  return true;
                }
                const discountRate = parseDecimalInput(text);
                if (
                  discountRate === null ||
                  discountRate.startsWith('-') ||
                  compare(discountRate, '100') > 0
                ) {
                  return false;
                }
                actions.update(row.key, { discountRate });
                return true;
              },
              numeric: true,
              enabled: (row: LineRow) => !row.isFreeGoods,
            },
          }
        : {}),
    },
    {
      key: 'vat',
      header: t('column.vat'),
      share: 0.85,
      figure: true,
      cell: (row) => row.figures && <Rate value={row.figures.tvaRate} className="text-ink2" />,
    },
    {
      key: 'amount',
      header: t('line.amount'),
      share: 1.55,
      figure: true,
      cell: (row) => row.figures && <Amount value={row.figures.lineHt} className={stale(row)} />,
    },
  ];
}
