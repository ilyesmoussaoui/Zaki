import {
  Chip,
  EmptyState,
  Figure,
  Rate,
  SearchField,
  Segmented,
  type Column,
  type Tone,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { useDeferredValue, useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { useApi, useApiPages } from '../api.js';
import { useSession } from '../session.js';
import { FilterSelect, LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import { PackChain } from './packs.js';
import { ProductFile } from './product-file.js';

export const PRODUCTS = '/stock/products';

export function Products() {
  const [, params] = useRoute(`${PRODUCTS}/:id`);
  return params ? <ProductFile key={params.id} id={params.id} /> : <ProductList />;
}

type Status = Api.Product['status'];
const TONES: Record<Status, Tone> = { ACTIVE: 'ok', BLOCKED: 'bad', ARCHIVED: 'mute' };
export function ProductStatus({ status }: { status: Status }) {
  const t = useT();
  return <Chip tone={TONES[status]}>{t(`product.${status}`)}</Chip>;
}

function ProductList() {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [typed, setTyped] = useState('');
  const [status, setStatus] = useState<Status>('ACTIVE');
  const [familyId, setFamilyId] = useState('');
  const q = useDeferredValue(typed.trim());
  const families = useApi(api.productFamilies.list, {});
  const familyOf = new Map(
    families.data?.items.map((item) => [item.id, name(item.nameFr, item.nameAr)]),
  );
  const list = useApiPages(api.products.list, {
    query: { status, ...(q ? { q } : {}), ...(familyId ? { familyId } : {}) },
  });
  const columns: Column<Api.Product>[] = [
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
    {
      key: 'family',
      header: t('product.family'),
      share: 1.4,
      cell: (row) => row.familyId && familyOf.get(row.familyId),
    },
    {
      key: 'packs',
      header: t('product.packs'),
      share: 2.2,
      cell: (row) => <PackChain packs={row.packagings} />,
    },
    {
      key: 'barcode',
      header: t('pack.barcodes'),
      share: 1.5,
      cell: (row) => {
        const pack = row.packagings.find((item) => item.isSalesDefault) ?? row.packagings[0];
        return pack?.barcodes[0] && <Figure className="text-ink2">{pack.barcodes[0].code}</Figure>;
      },
    },
    {
      key: 'vat',
      header: t('column.vat'),
      figure: true,
      share: 0.7,
      cell: (row) => row.tvaRate !== null && <Rate value={row.tvaRate} />,
    },
  ];
  return (
    <LedgerPage
      title={t('page.stock.products')}
      filters={
        <>
          <SearchField label={t('products.search')} value={typed} onChange={setTyped} />
          <Segmented
            label={t('product.status')}
            value={status}
            options={(['ACTIVE', 'BLOCKED', 'ARCHIVED'] as const).map((value) => ({
              value,
              label: t(`filter.${value}`),
            }))}
            onChange={setStatus}
          />
          <FilterSelect
            label={t('product.family')}
            value={familyId}
            options={[
              { value: '', label: t('filter.families') },
              ...[...familyOf].map(([value, label]) => ({ value, label })),
            ]}
            onChange={setFamilyId}
          />
        </>
      }
    >
      <PagedTable
        pages={list}
        minWidth={900}
        label={t('page.stock.products')}
        columns={columns}
        rowKey={(row) => row.id}
        rowHref={(row) => `${PRODUCTS}/${row.id}`}
        empty={
          q || familyId || status !== 'ACTIVE' ? (
            <EmptyState title={t('products.none')}>{t('products.noneHint')}</EmptyState>
          ) : (
            <EmptyState title={t('products.empty')}>
              {can(api.products.create) && t('products.emptyHint')}
            </EmptyState>
          )
        }
      />
      {can(api.products.create) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            navigate(`${PRODUCTS}/new`);
          }}
        >
          {t('products.new')}
        </PrimaryAction>
      )}
    </LedgerPage>
  );
}
