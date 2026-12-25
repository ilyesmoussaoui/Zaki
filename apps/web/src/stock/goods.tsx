import { Figure, type EntryColumn } from '@zaki/ui';
import type { api } from '@zaki/contracts';
import { parseDecimalInput } from '@zaki/i18n';
import { compare, typing } from '../decimal.js';
import { useNames } from '../shared/names.js';
import { useT } from './messages.js';

/** One line of goods that is counted in a pack: what transfers and corrections share. */
export interface GoodsLine {
  readonly key: string;
  readonly productId: string;
  readonly sku: string;
  readonly nameFr: string;
  readonly nameAr: string | null;
  readonly packagingId: string;
  readonly packFr: string;
  readonly packAr: string | null;
  readonly packQuantity: string;
  /** In this pack. */
  readonly quantity: string;
}

let counter = 0;
const newKey = () => `g${++counter}`;

export const lineOf = (product: api.ProductHit, packagingId?: string): GoodsLine | undefined => {
  const pack =
    product.packagings.find(({ id }) => id === packagingId) ??
    product.packagings.find((item) => item.isSalesDefault) ??
    product.packagings[0];
  return (
    pack && {
      key: newKey(),
      productId: product.id,
      sku: product.sku,
      nameFr: product.nameFr,
      nameAr: product.nameAr,
      ...packFields(pack),
      quantity: '1',
    }
  );
};
export const packFields = (pack: api.Packaging) => ({
  packagingId: pack.id,
  packFr: pack.nameFr,
  packAr: pack.nameAr,
  packQuantity: pack.baseQuantity,
});
export const keyed = <Line,>(line: Line): Line & { key: string } => ({ ...line, key: newKey() });

/** Reference, name and pack. Without `onUnit` they are only read. */
export function useGoodsColumns<Row extends GoodsLine>(
  onUnit?: (row: Row) => void,
): EntryColumn<Row>[] {
  const t = useT();
  const name = useNames();
  return [
    {
      key: 'number',
      header: t('column.number'),
      share: 0.6,
      cell: (_row, index) => <Figure className="text-ink3">{index + 1}</Figure>,
    },
    {
      key: 'sku',
      header: t('column.reference'),
      share: 1.2,
      cell: (row) => <Figure className="text-ink2">{row.sku}</Figure>,
    },
    {
      key: 'name',
      header: t('column.name'),
      share: 3.4,
      cell: (row) => <bdi>{name(row.nameFr, row.nameAr)}</bdi>,
    },
    {
      key: 'unit',
      header: t('column.unit'),
      share: 1.4,
      cell: (row) => (
        <span className="flex gap-1">
          <span className="truncate">{name(row.packFr, row.packAr)}</span>
          {compare(row.packQuantity, '1') !== 0 && (
            <Figure className="text-ink2">× {typing(row.packQuantity)}</Figure>
          )}
        </span>
      ),
      ...(onUnit
        ? { pick: { label: (row: Row) => t('line.unitOf', { product: row.sku }), open: onUnit } }
        : {}),
    },
  ];
}

/** A cell with a figure. `accept` says which figures make sense there. */
export function figureCell<Row extends { sku: string }>({
  label,
  value,
  accept,
  onChange,
}: {
  label: (row: Row) => string;
  value: (row: Row) => string | null | undefined;
  accept: (figure: string) => boolean;
  onChange: (row: Row, figure: string) => void;
}): NonNullable<EntryColumn<Row>['edit']> {
  return {
    label,
    value: (row) => typing(value(row)),
    commit: (row, typed) => {
      const figure = parseDecimalInput(typed);
      if (figure === null || !accept(figure)) return false;
      if (figure !== value(row)) onChange(row, figure);
      return true;
    },
  };
}
