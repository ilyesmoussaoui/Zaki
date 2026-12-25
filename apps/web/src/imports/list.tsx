import {
  Amount,
  buttonClass,
  Chip,
  DateText,
  EmptyState,
  Figure,
  Link,
  SearchField,
  Segmented,
  type Column,
} from '@zaki/ui';
import { api } from '@zaki/contracts';
import { useDeferredValue, useState } from 'react';
import { useLocation } from 'wouter';
import { useApiPages } from '../api.js';
import { isPositive } from '../decimal.js';
import { useSession } from '../session.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { fileHref, FILES, STATUS_TONE } from './files.js';
import { useT } from './messages.js';
import { Coefficient } from './parts.js';

type State = 'ACTIVE' | 'CLOSED' | 'ALL';

export function ImportList() {
  const t = useT();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [typed, setTyped] = useState('');
  const [state, setState] = useState<State>('ACTIVE');
  const q = useDeferredValue(typed.trim());
  const list = useApiPages(api.importFiles.list, { query: { state, ...(q ? { q } : {}) } });
  const mayCreate = can(api.importFiles.create);
  const columns: Column<api.ImportFileSummary>[] = [
    {
      key: 'number',
      header: t('file.number'),
      share: 1.35,
      cell: (row) => <Figure>{row.number}</Figure>,
    },
    {
      key: 'supplier',
      header: t('file.supplier'),
      share: 2.3,
      cell: (row) => <bdi>{row.supplierName}</bdi>,
    },
    {
      key: 'state',
      header: t('file.state'),
      share: 1.35,
      cell: (row) => <Chip tone={STATUS_TONE[row.status]}>{t(`status.${row.status}`)}</Chip>,
    },
    {
      key: 'arrived',
      header: t('step.arrived'),
      share: 1.05,
      cell: (row) => row.arrivedOn && <DateText value={row.arrivedOn} />,
    },
    {
      key: 'goods',
      header: t('list.goods'),
      share: 1.5,
      figure: true,
      cell: (row) =>
        isPositive(row.goodsForeign) && (
          <Figure>
            <Amount value={row.goodsForeign} />{' '}
            <span className="text-ink2">{row.currencyCode}</span>
          </Figure>
        ),
    },
    {
      key: 'landed',
      header: t('list.landed'),
      share: 1.6,
      figure: true,
      cell: (row) =>
        isPositive(row.landedDzd) && <Amount value={row.landedDzd} className="font-semibold" />,
    },
    {
      key: 'coefficient',
      header: t('cost.coefficient'),
      share: 0.95,
      figure: true,
      cell: (row) => <Coefficient value={row.coefficient} estimated={row.estimateCount > 0} />,
    },
  ];
  return (
    <>
      <LedgerPage
        title={t('page.import.files')}
        hint={t('list.hint')}
        filters={
          <>
            <SearchField label={t('list.search')} value={typed} onChange={setTyped} />
            <Segmented
              label={t('file.state')}
              value={state}
              options={(['ACTIVE', 'CLOSED', 'ALL'] as const).map((value) => ({
                value,
                label: t(`filter.${value}`),
              }))}
              onChange={setState}
            />
          </>
        }
      >
        <PagedTable
          pages={list}
          label={t('page.import.files')}
          columns={columns}
          rowKey={(row) => row.id}
          rowHref={(row) => fileHref(row.id)}
          minWidth={900}
          empty={
            <EmptyState
              title={t(q ? 'list.noneFound' : 'list.none')}
              action={
                mayCreate &&
                !q && (
                  <Link href={`${FILES}/new`} className={buttonClass()}>
                    {t('list.new')}
                  </Link>
                )
              }
            >
              {!q && t('list.noneHint')}
            </EmptyState>
          }
        />
      </LedgerPage>
      {mayCreate && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            navigate(`${FILES}/new`);
          }}
        >
          {t('list.new')}
        </PrimaryAction>
      )}
    </>
  );
}
