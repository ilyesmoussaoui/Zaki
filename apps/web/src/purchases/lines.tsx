import { Amount, Figure, Quantity, Rate, type EntryColumn, type RowTone } from '@zaki/ui';
import { formatAmount, formatQuantity, parseDecimalInput } from '@zaki/i18n';
import { compare, isNegative, isPositive, isZero, multiply, typing } from '../decimal.js';
import { useLotColumns } from '../lots/columns.js';
import { useNames } from '../shared/names.js';
import type { Purchase, PurchaseType } from './documents.js';
import type { PurchaseDraftLine } from './draft.js';
import { useT } from './messages.js';

export interface PurchaseRow extends PurchaseDraftLine {
  readonly figures: Purchase['lines'][number] | undefined;
  readonly warnings: Purchase['warnings'];
  /** The figures belong to what is typed now. */
  readonly fresh: boolean;
}
export const toneOf = (row: PurchaseRow): RowTone | undefined =>
  row.warnings.length > 0 ? 'warn' : undefined;

export interface PurchaseActions {
  update: (key: string, change: Partial<Omit<PurchaseDraftLine, 'key'>>) => void;
  nextUnit: (line: PurchaseDraftLine) => void;
  chooseTva: (line: PurchaseDraftLine) => void;
  /** The number of a lot was typed. Its dates may already be known. */
  nameLot: (line: PurchaseDraftLine, lotNumber: string | null) => void;
}

/** The columns of the grid. Without `actions` the paper is only read. */
export function usePurchaseColumns(
  type: PurchaseType,
  actions?: PurchaseActions,
): EntryColumn<PurchaseRow>[] {
  const t = useT();
  const what = (row: PurchaseRow) => row.sku ?? row.name;
  // Nobody knows the lot of goods that are only ordered.
  const lotColumns = useLotColumns<PurchaseRow>(
    actions && {
      nameOf: what,
      enabled: (row) => row.tracksLots,
      onLot: actions.nameLot,
      onExpiry: (row, expiryDate) => {
        actions.update(row.key, { expiryDate });
      },
    },
  );
  const lots = type === 'BON_COMMANDE' ? [] : lotColumns;
  const name = useNames();
  const note = (row: PurchaseRow) => {
    const [first] = row.warnings;
    if (!first) {
      if (!actions || !isZero(row.unitPriceHt)) return null;
      return <b className="font-semibold text-warn">{t('line.noPrice')}</b>;
    }
    const { lastPriceHt, remaining } = first.params ?? {};
    return (
      <b className="font-semibold text-warn">
        {first.code === 'price_changed' && lastPriceHt
          ? t('line.lastPrice', { price: formatAmount(lastPriceHt) })
          : first.code === 'more_than_ordered' && remaining
            ? t('line.ordered', { quantity: formatQuantity(remaining) })
            : first.code === 'lot_missing'
              ? t('line.lotMissing')
              : first.code === 'lot_expires_soon'
                ? t('line.expiresSoon')
                : null}
      </b>
    );
  };
  const figure = (
    label: (row: PurchaseRow) => string,
    value: (row: PurchaseRow) => string,
    accept: (figure: string) => boolean,
    change: (figure: string) => Partial<PurchaseDraftLine>,
  ): Pick<EntryColumn<PurchaseRow>, 'edit'> =>
    actions
      ? {
          edit: {
            label,
            value,
            commit: (row, typed) => {
              const parsed = parseDecimalInput(typed.replace('%', '').trim() || '0');
              if (parsed === null || !accept(parsed)) return false;
              if (typing(parsed) !== (value(row) || '0')) actions.update(row.key, change(parsed));
              return true;
            },
            numeric: true,
          },
        }
      : {};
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
      share: 1.25,
      cell: (row) => <Figure className="text-ink2">{row.sku ?? '–'}</Figure>,
    },
    {
      key: 'name',
      header: t('column.name'),
      share: 3.6,
      cell: (row) => (
        <span className="flex gap-2.5">
          <span className="truncate">{name(row.name, row.nameAr)}</span>
          <span className="shrink-0 text-[13px]">{note(row)}</span>
        </span>
      ),
    },
    {
      key: 'unit',
      header: t('column.unit'),
      share: 1.5,
      cell: (row) =>
        row.packFr && (
          <span className="flex gap-1">
            <span className="truncate">{name(row.packFr, row.packAr)}</span>
            {compare(row.packQuantity, '1') !== 0 && (
              <Figure className="text-ink2">× {typing(row.packQuantity)}</Figure>
            )}
          </span>
        ),
      ...(actions
        ? {
            pick: {
              label: (row: PurchaseRow) => t('line.unitOf', { product: what(row) }),
              open: actions.nextUnit,
              enabled: (row: PurchaseRow) => row.productId !== null && row.sourceLineId === null,
            },
          }
        : {}),
    },
    {
      key: 'quantity',
      header: t('column.quantity'),
      share: 0.9,
      figure: true,
      cell: (row) => <Quantity value={row.quantity} />,
      ...figure(
        (row) => t('line.quantityOf', { product: what(row) }),
        (row) => typing(row.quantity),
        isPositive,
        (quantity) => ({ quantity }),
      ),
    },
    // The lot and its date take this room. Quantity and unit still tell the pieces.
    ...(lots.length > 0
      ? []
      : [
          {
            key: 'pieces',
            header: t('line.pieces'),
            share: 0.9,
            figure: true,
            cell: (row: PurchaseRow) =>
              row.productId !== null && (
                <Quantity value={multiply(row.quantity, row.packQuantity)} className="text-ink2" />
              ),
          },
        ]),
    ...lots,
    {
      key: 'price',
      header: t('column.price'),
      share: 1.3,
      figure: true,
      cell: (row) => <Amount value={row.unitPriceHt} />,
      ...figure(
        (row) => t('line.priceOf', { product: what(row) }),
        (row) => typing(row.unitPriceHt),
        (value) => !isNegative(value),
        (unitPriceHt) => ({ unitPriceHt }),
      ),
    },
    {
      key: 'discount',
      header: t('line.discount'),
      share: 0.95,
      figure: true,
      cell: (row) => !isZero(row.discountRate) && <Rate value={row.discountRate} />,
      ...figure(
        (row) => t('line.discountOf', { product: what(row) }),
        (row) => typing(row.discountRate).replace(/^0$/, ''),
        (value) => !isNegative(value) && compare(value, '100') <= 0,
        (discountRate) => ({ discountRate }),
      ),
    },
    {
      key: 'vat',
      header: t('column.vat'),
      share: 0.85,
      figure: true,
      cell: (row) => row.figures && <Rate value={row.figures.tvaRate} className="text-ink2" />,
      ...(actions
        ? {
            pick: {
              label: (row: PurchaseRow) => t('line.vatOf', { product: what(row) }),
              open: actions.chooseTva,
              enabled: (row: PurchaseRow) => row.productId === null,
            },
          }
        : {}),
    },
    {
      key: 'amount',
      header: t('line.amount'),
      share: 1.6,
      figure: true,
      cell: (row) =>
        row.figures && (
          <Amount value={row.figures.lineHt} className={row.fresh ? '' : 'text-ink3'} />
        ),
    },
  ];
}
