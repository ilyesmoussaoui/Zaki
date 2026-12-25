import {
  Amount,
  Box,
  cx,
  DateField,
  EmptyState,
  ErrorNotice,
  Figure,
  GoLink,
  InstantText,
  Line,
  NetPanel,
  Quantity,
  SearchField,
  Segmented,
  useShortcuts,
  Workspace,
  type Column,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { formatAmount } from '@zaki/i18n';
import { useDeferredValue, useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { useApi, useApiPages } from '../api.js';
import { isNegative, isPositive, isZero } from '../decimal.js';
import { useSession } from '../session.js';
import { useFollowsLots } from '../lots/columns.js';
import { LOTS } from '../lots/parts.js';
import { FilterSelect, LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import { OperationSheet } from './operation.js';
import { InPacks } from './packs.js';
import { LEVELS, PRODUCTS } from './paths.js';
import { useWarehouses } from './use-warehouses.js';

export function Levels() {
  const [, params] = useRoute(`${LEVELS}/:id`);
  if (!params) return <LevelList />;
  return params.id === 'operation' ? (
    <OperationSheet />
  ) : (
    <ProductCard key={params.id} productId={params.id} />
  );
}

type Show = 'all' | 'low' | 'negative';
/** Past three depots the columns no longer fit: the filter then chooses one. */
const MOST_COLUMNS = 3;

function LevelList() {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [typed, setTyped] = useState('');
  const [show, setShow] = useState<Show>('all');
  const [warehouseId, setWarehouseId] = useState('');
  const [familyId, setFamilyId] = useState('');
  const q = useDeferredValue(typed.trim());
  const warehouses = useWarehouses();
  const families = useApi(api.productFamilies.list, {});
  const list = useApiPages(api.stock.levels, {
    query: {
      show,
      ...(q ? { q } : {}),
      ...(warehouseId ? { warehouseId } : {}),
      ...(familyId ? { familyId } : {}),
    },
  });
  const several = warehouses.length > 1;
  const costs = list.items?.some(({ pmp }) => pmp !== null) ?? false;
  const quantity = (value: string, className = '') => (
    <Quantity value={value} className={cx(isNegative(value) && 'text-stamp', className)} />
  );
  const columns: Column<Api.StockLevel>[] = [
    {
      key: 'name',
      header: t('column.name'),
      share: 3,
      cell: (row) => <bdi>{name(row.nameFr, row.nameAr)}</bdi>,
    },
    {
      key: 'sku',
      header: t('column.reference'),
      share: 1.1,
      cell: (row) => <Figure className="text-ink2">{row.sku}</Figure>,
    },
    ...(several && !warehouseId && warehouses.length <= MOST_COLUMNS
      ? warehouses.map((depot): Column<Api.StockLevel> => ({
          key: depot.id,
          header: name(depot.name, depot.nameAr),
          share: 1.3,
          figure: true,
          cell: (row) => {
            const hold = row.warehouses.find((item) => item.warehouseId === depot.id);
            return !hold || isZero(hold.onHand) ? (
              <span className="text-ink3">–</span>
            ) : (
              quantity(hold.onHand, 'text-ink2')
            );
          },
        }))
      : []),
    {
      key: 'onHand',
      header: t('levels.onHand'),
      share: 1.1,
      figure: true,
      cell: (row) => quantity(row.onHand, 'font-semibold'),
    },
    {
      key: 'available',
      header: t('levels.available'),
      share: 1.1,
      figure: true,
      cell: (row) => quantity(row.available),
    },
    {
      key: 'min',
      header: t('levels.min'),
      share: 1,
      figure: true,
      cell: (row) => (
        <Quantity
          value={row.minQuantity}
          className={row.isLow ? 'font-semibold text-warn' : 'text-ink2'}
        />
      ),
    },
    ...(costs
      ? [
          {
            key: 'pmp',
            header: t('levels.pmp'),
            share: 1,
            figure: true,
            cell: (row: Api.StockLevel) => row.pmp && <Amount value={row.pmp} />,
          },
          {
            key: 'value',
            header: t('levels.value'),
            share: 1.4,
            figure: true,
            cell: (row: Api.StockLevel) => row.stockValue && <Amount value={row.stockValue} />,
          },
        ]
      : []),
  ];
  return (
    <LedgerPage
      title={t('page.stock.levels')}
      hint={t('levels.hint')}
      filters={
        <>
          <SearchField label={t('products.search')} value={typed} onChange={setTyped} />
          <Segmented
            label={t('levels.show')}
            value={show}
            options={(['all', 'low', 'negative'] as const).map((value) => ({
              value,
              label: t(`levels.${value}`),
            }))}
            onChange={setShow}
          />
          {several && (
            <FilterSelect
              label={t('column.warehouse')}
              value={warehouseId}
              options={[
                { value: '', label: t('filter.warehouses') },
                ...warehouses.map((item) => ({
                  value: item.id,
                  label: name(item.name, item.nameAr),
                })),
              ]}
              onChange={setWarehouseId}
            />
          )}
          <FilterSelect
            label={t('product.family')}
            value={familyId}
            options={[
              { value: '', label: t('filter.families') },
              ...(families.data?.items.map((item) => ({
                value: item.id,
                label: name(item.nameFr, item.nameAr),
              })) ?? []),
            ]}
            onChange={setFamilyId}
          />
        </>
      }
    >
      <PagedTable
        pages={list}
        minWidth={940}
        label={t('page.stock.levels')}
        columns={columns}
        rowKey={(row) => row.productId}
        rowHref={(row) => `${LEVELS}/${row.productId}`}
        empty={
          show === 'all' && !q && !warehouseId && !familyId ? (
            <EmptyState title={t('products.empty')}>{t('levels.emptyHint')}</EmptyState>
          ) : (
            <EmptyState title={t(show === 'all' ? 'products.none' : `levels.none.${show}`)}>
              {show === 'all' && t('products.noneHint')}
            </EmptyState>
          )
        }
      />
      {can(api.stockOperations.create) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            navigate(`${LEVELS}/operation`);
          }}
        >
          {t('operation.new')}
        </PrimaryAction>
      )}
    </LedgerPage>
  );
}

const TYPES = [
  'PURCHASE_RECEIPT',
  'SALE_ISSUE',
  'SALE_RETURN',
  'TRANSFER_IN',
  'TRANSFER_OUT',
  'ADJUSTMENT',
  'INVENTORY_COUNT',
  'LOSS',
] as const;

/** The product's card: everything that went in and out, newest first. */
function ProductCard({ productId }: { productId: string }) {
  const t = useT();
  const lots = useFollowsLots();
  const name = useNames();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const warehouses = useWarehouses();
  const [warehouseId, setWarehouseId] = useState('');
  const [type, setType] = useState<(typeof TYPES)[number] | ''>('');
  const [from, setFrom] = useState('');
  const isDate = /^\d{4}-\d{2}-\d{2}$/.test(from);
  const product = useApi(
    api.products.get,
    { params: { id: productId } },
    { enabled: can(api.products.get) },
  );
  const level = useApi(
    api.stock.levels,
    { query: { q: product.data?.sku ?? '' } },
    { enabled: product.data !== undefined },
  );
  const movements = useApiPages(api.stock.movements, {
    query: {
      productId,
      ...(warehouseId ? { warehouseId } : {}),
      ...(type ? { type } : {}),
      ...(isDate ? { from } : {}),
    },
  });
  useShortcuts([
    {
      combo: 'Escape',
      label: t('action.close'),
      run: () => {
        navigate(LEVELS);
      },
    },
  ]);
  const held = level.data?.items.find((item) => item.productId === productId);
  const pack = product.data?.packagings.find((item) => item.isSalesDefault);
  const depotName = (id: string) => {
    const depot = warehouses.find((item) => item.id === id);
    return depot && name(depot.name, depot.nameAr);
  };
  const costs = movements.items?.some(({ pmpAfter }) => pmpAfter !== null) ?? false;
  const columns: Column<Api.StockMovement>[] = [
    {
      key: 'when',
      header: t('movement.when'),
      share: 1.5,
      cell: (row) => <InstantText value={row.occurredAt} />,
    },
    {
      key: 'type',
      header: t('movement.type'),
      share: 1.6,
      cell: (row) => t(`movement.${row.type}`),
    },
    {
      key: 'reference',
      header: t('movement.reference'),
      share: 1.5,
      cell: (row) => row.reference && <Figure>{row.reference}</Figure>,
    },
    ...(lots
      ? [
          {
            key: 'lot',
            header: t('key.lot'),
            share: 1,
            cell: (row: Api.StockMovement) =>
              row.lot && (
                <GoLink href={`${LOTS}/${row.lot.lotId}`}>
                  <Figure>{row.lot.lotNumber}</Figure>
                </GoLink>
              ),
          },
        ]
      : []),
    ...(warehouses.length > 1
      ? [
          {
            key: 'depot',
            header: t('column.warehouse'),
            share: 1.5,
            cell: (row: Api.StockMovement) => depotName(row.warehouseId),
          },
        ]
      : []),
    {
      key: 'in',
      header: t('movement.in'),
      share: 0.9,
      figure: true,
      cell: (row) =>
        isPositive(row.quantity) && <Quantity value={row.quantity} className="text-ok" />,
    },
    {
      key: 'out',
      header: t('movement.out'),
      share: 0.9,
      figure: true,
      cell: (row) => isNegative(row.quantity) && <Quantity value={row.quantity.slice(1)} />,
    },
    {
      key: 'after',
      header: t('movement.after'),
      share: 1,
      figure: true,
      cell: (row) =>
        row.quantityAfter && <Quantity value={row.quantityAfter} className="font-semibold" />,
    },
    ...(costs
      ? [
          {
            key: 'pmp',
            header: t('levels.pmp'),
            share: 0.9,
            figure: true,
            cell: (row: Api.StockMovement) => row.pmpAfter && <Amount value={row.pmpAfter} />,
          },
        ]
      : []),
  ];
  return (
    <Workspace
      aside={
        held && (
          <>
            <Box title={t('aside.stock')}>
              {held.warehouses.map((item) => (
                <Line key={item.warehouseId} label={depotName(item.warehouseId)}>
                  <Quantity value={item.onHand} />
                </Line>
              ))}
              {!isZero(held.reserved) && (
                <Line label={t('levels.reserved')}>
                  <Quantity value={`-${held.reserved}`} />
                </Line>
              )}
              <Line label={t('levels.available')} strong ruled>
                <Quantity value={held.available} />
              </Line>
              {!isZero(held.inTransit) && (
                <Line label={t('levels.inTransit')}>
                  <Quantity value={held.inTransit} />
                </Line>
              )}
              {pack && (
                <p className="text-end text-label text-ink2">
                  <InPacks quantity={held.onHand} pack={pack} />
                </p>
              )}
              <Line label={t('levels.min')}>
                <Quantity value={held.minQuantity} />
              </Line>
            </Box>
            {held.stockValue !== null && (
              <NetPanel
                label={t('levels.value')}
                below={held.pmp && `${t('levels.pmp')} ${formatAmount(held.pmp)}`}
              >
                {formatAmount(held.stockValue)}
              </NetPanel>
            )}
          </>
        )
      }
    >
      <div className="px-6 pt-5 pb-4">
        <p className="text-ink2">{t('movement.title')}</p>
        <h1 className="text-title">
          {product.data && <bdi>{name(product.data.nameFr, product.data.nameAr)}</bdi>}
        </h1>
        {product.data && (
          <p className="mt-1 flex gap-3">
            <Figure className="text-ink2">{product.data.sku}</Figure>
            <GoLink href={`${PRODUCTS}/${productId}`}>{t('movement.openProduct')}</GoLink>
          </p>
        )}
      </div>
      <div className="flex flex-wrap items-end gap-3 px-6 pb-3">
        <DateField
          className="w-[140px]"
          label={t('movement.since')}
          value={from}
          onChange={setFrom}
        />
        <FilterSelect
          label={t('movement.type')}
          value={type}
          options={[
            { value: '', label: t('movement.allTypes') },
            ...TYPES.map((value) => ({ value, label: t(`movement.${value}`) })),
          ]}
          onChange={setType}
        />
        {warehouses.length > 1 && (
          <FilterSelect
            label={t('column.warehouse')}
            value={warehouseId}
            options={[
              { value: '', label: t('filter.warehouses') },
              ...warehouses.map((item) => ({
                value: item.id,
                label: name(item.name, item.nameAr),
              })),
            ]}
            onChange={setWarehouseId}
          />
        )}
      </div>
      <div className="px-6 pb-8">
        {product.error ? (
          <ErrorNotice error={product.error} />
        ) : (
          <PagedTable
            pages={movements}
            minWidth={lots ? 920 : 820}
            label={t('movement.title')}
            columns={columns}
            rowKey={(row) => row.id}
            empty={<EmptyState title={t('movement.none')} />}
          />
        )}
      </div>
    </Workspace>
  );
}
