import { Amount, DateText, EmptyState, Figure, GoLink, Quantity, type Column } from '@zaki/ui';
import { api, type ResponseOf } from '@zaki/contracts';
import { useApiPages } from '../api.js';
import { useNames } from '../shared/names.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { fileHref } from './files.js';
import { useT } from './messages.js';
import { Coefficient, RateText } from './parts.js';

type Row = ResponseOf<typeof api.landedCosts.list>['items'][number];

/** What each product has cost to bring in, reception by reception. */
export function LandedCosts() {
  const t = useT();
  const name = useNames();
  const pages = useApiPages(api.landedCosts.list, { query: {} });
  const columns: Column<Row>[] = [
    {
      key: 'date',
      header: t('step.received'),
      share: 1,
      cell: (row) => <DateText value={row.receivedOn} />,
    },
    {
      key: 'sku',
      header: t('goods.reference'),
      share: 1.1,
      cell: (row) => <Figure className="text-ink2">{row.sku}</Figure>,
    },
    {
      key: 'name',
      header: t('goods.name'),
      share: 2.6,
      cell: (row) => <bdi>{name(row.nameFr, row.nameAr)}</bdi>,
    },
    {
      key: 'file',
      header: t('file.number'),
      share: 1.35,
      cell: (row) => (
        <GoLink href={fileHref(row.importFileId)}>
          <Figure>{row.importNumber}</Figure>
        </GoLink>
      ),
    },
    {
      key: 'quantity',
      header: t('goods.pieces'),
      share: 0.95,
      figure: true,
      cell: (row) => <Quantity value={row.quantity} />,
    },
    {
      key: 'price',
      header: t('landed.price'),
      share: 1.25,
      figure: true,
      cell: (row) => (
        <Figure>
          <Amount value={row.unitPriceForeign} />{' '}
          <span className="text-ink2">{row.currencyCode}</span>
        </Figure>
      ),
    },
    {
      key: 'rate',
      header: t('landed.rate'),
      share: 0.95,
      figure: true,
      cell: (row) => <RateText value={row.exchangeRate} />,
    },
    {
      key: 'cost',
      header: t('goods.unitCost'),
      share: 1.2,
      figure: true,
      cell: (row) => <Amount value={row.landedUnitCost} className="font-semibold" />,
    },
    {
      key: 'coefficient',
      header: t('cost.coefficient'),
      share: 0.95,
      figure: true,
      cell: (row) => <Coefficient value={row.coefficient} />,
    },
  ];
  return (
    <LedgerPage title={t('page.import.landed-costs')} hint={t('landed.hint')}>
      <PagedTable
        pages={pages}
        label={t('page.import.landed-costs')}
        columns={columns}
        rowKey={(row) => row.id}
        minWidth={960}
        empty={<EmptyState title={t('landed.none')}>{t('landed.noneHint')}</EmptyState>}
      />
    </LedgerPage>
  );
}
