import {
  Amount,
  cx,
  EmptyState,
  Figure,
  SearchField,
  Segmented,
  useLocale,
  type Column,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { WILAYAS } from '@zaki/i18n';
import { useDeferredValue, useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { useApiPages } from '../api.js';
import { isNegative } from '../decimal.js';
import { useSession } from '../session.js';
import { FilterSelect, LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { ClientFile } from './file.js';
import { useT } from './messages.js';
import { DIRECTORY } from './draft.js';
import { ClientChips } from './status.js';

export function Directory() {
  const [, params] = useRoute(`${DIRECTORY}/:id`);
  return params ? <ClientFile key={params.id} id={params.id} /> : <ClientList />;
}

type State = 'ALL' | 'ACTIVE' | 'BLOCKED' | 'ARCHIVED';
const EVERYWHERE = '';

function ClientList() {
  const t = useT();
  const name = useNames();
  const { locale } = useLocale();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [typed, setTyped] = useState('');
  const [state, setState] = useState<State>('ALL');
  const [wilaya, setWilaya] = useState(EVERYWHERE);
  const q = useDeferredValue(typed.trim());
  const list = useApiPages(api.clients.list, {
    query: {
      ...(q ? { q } : {}),
      ...(state === 'ALL' ? {} : { state }),
      ...(wilaya === EVERYWHERE ? {} : { wilayaCode: wilaya }),
    },
  });
  const columns: Column<Api.ClientSummary>[] = [
    {
      key: 'name',
      header: t('field.legalName'),
      share: 3,
      cell: (row) => <bdi>{name(row.legalName, row.legalNameAr)}</bdi>,
    },
    {
      key: 'code',
      header: t('field.code'),
      share: 0.9,
      cell: (row) => <Figure className="text-ink2">{row.code}</Figure>,
    },
    {
      key: 'place',
      header: t('field.commune'),
      share: 1.2,
      cell: (row) => row.commune && name(row.commune.nameFr, row.commune.nameAr),
    },
    {
      key: 'state',
      header: t('list.state'),
      share: 2,
      cell: (row) => (
        <span className="flex gap-1.5">
          <ClientChips client={row} />
        </span>
      ),
    },
    {
      key: 'used',
      header: t('credit.used'),
      figure: true,
      share: 1.3,
      cell: (row) => <Amount value={row.exposure.total} />,
    },
    {
      key: 'available',
      header: t('credit.available'),
      figure: true,
      share: 1.3,
      cell: ({ exposure: { available } }) =>
        available === null ? (
          <span className="font-sans text-label text-ink2">{t('credit.unlimited')}</span>
        ) : (
          <Amount
            value={available}
            className={cx('font-semibold', isNegative(available) && 'text-stamp')}
          />
        ),
    },
  ];
  return (
    <LedgerPage
      title={t('list.title')}
      filters={
        <>
          <SearchField label={t('list.search')} value={typed} onChange={setTyped} />
          <Segmented
            label={t('list.state')}
            value={state}
            options={(['ALL', 'ACTIVE', 'BLOCKED', 'ARCHIVED'] as const).map((value) => ({
              value,
              label: t(`filter.${value}`),
            }))}
            onChange={setState}
          />
          <FilterSelect
            label={t('field.wilaya')}
            value={wilaya}
            options={[
              { value: EVERYWHERE, label: t('filter.everywhere') },
              ...Object.entries(WILAYAS)
                .sort(([a], [b]) => a.localeCompare(b))
                .map(([code, names]) => ({
                  value: code,
                  label: `${code} ${locale === 'ar' ? names.ar : names.fr}`,
                })),
            ]}
            onChange={setWilaya}
          />
        </>
      }
    >
      <PagedTable
        pages={list}
        minWidth={860}
        label={t('list.title')}
        columns={columns}
        rowKey={(row) => row.id}
        rowHref={(row) => `${DIRECTORY}/${row.id}`}
        empty={
          q || state !== 'ALL' || wilaya !== EVERYWHERE ? (
            <EmptyState title={t('list.none')}>{t('list.noneHint')}</EmptyState>
          ) : (
            <EmptyState title={t('list.empty')}>
              {can(api.clients.create) && t('list.emptyHint')}
            </EmptyState>
          )
        }
      />
      {can(api.clients.create) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            navigate(`${DIRECTORY}/new`);
          }}
        >
          {t('new.title')}
        </PrimaryAction>
      )}
    </LedgerPage>
  );
}
