import {
  Amount,
  EmptyState,
  Figure,
  Quantity,
  SearchField,
  Segmented,
  useShortcuts,
  type Column,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { algiersDate } from '@zaki/i18n';
import { useDeferredValue, useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { useApi, useApiPages } from '../api.js';
import { isZero, sum } from '../decimal.js';
import { ClientPicker, SupplierPicker } from '../pickers/index.js';
import { useSession } from '../session.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { periodOf, PeriodSelect, type Period } from '../shared/period.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { KindDialog, Kinds } from './kinds.js';
import { useT } from './messages.js';
import { Movements } from './movements.js';
import { PartnerFile } from './partner.js';
import { DEPOSITS, sizeOf } from './parts.js';

export function Deposits() {
  const [, params] = useRoute(`${DEPOSITS}/:id`);
  if (!params) return <DepositHome />;
  return params.id === 'new' ? <WhoReturns /> : <PartnerFile key={params.id} id={params.id} />;
}

const VIEWS = ['ours', 'theirs', 'movements', 'kinds'] as const;
type View = (typeof VIEWS)[number];

function DepositHome() {
  const t = useT();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [view, setView] = useState<View>('ours');
  const [typed, setTyped] = useState('');
  const [period, setPeriod] = useState<Period>('any');
  const [editing, setEditing] = useState<Api.Returnable | 'new' | null>(null);
  const q = useDeferredValue(typed.trim());
  const kinds = view === 'kinds';
  return (
    <LedgerPage
      title={t('page.stock.deposits')}
      hint={t(`hint.${view}`)}
      filters={
        <>
          <Segmented<View>
            label={t('view.label')}
            value={view}
            options={VIEWS.map((value) => ({ value, label: t(`view.${value}`) }))}
            onChange={setView}
          />
          {!kinds && <SearchField label={t('list.search')} value={typed} onChange={setTyped} />}
          {view === 'movements' && <PeriodSelect value={period} onChange={setPeriod} />}
        </>
      }
    >
      {(view === 'ours' || view === 'theirs') && <Balances key={view} show={view} q={q} />}
      {view === 'movements' && <Movements q={q} {...periodOf(period, algiersDate(new Date()))} />}
      {kinds && <Kinds onEdit={setEditing} />}
      {kinds
        ? can(api.returnables.create) && (
            <PrimaryAction
              key="kind"
              combo="F3"
              onRun={() => {
                setEditing('new');
              }}
            >
              {t('kind.new')}
            </PrimaryAction>
          )
        : can(api.packagingDeposits.record) && (
            <PrimaryAction
              key="record"
              combo="F3"
              onRun={() => {
                navigate(`${DEPOSITS}/new`);
              }}
            >
              {t('record.new')}
            </PrimaryAction>
          )}
      {editing && (
        <KindDialog
          kind={editing === 'new' ? null : editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
    </LedgerPage>
  );
}

/** Past four kinds the columns no longer fit: the figures then stand in one. */
const MOST_COLUMNS = 4;

function Balances({ show, q }: { show: 'ours' | 'theirs'; q: string }) {
  const t = useT();
  const name = useNames();
  const kinds = useApi(api.returnables.list, { query: {} });
  const list = useApiPages(api.packagingDeposits.balances, {
    query: { show, ...(q ? { q } : {}) },
  });
  // Someone who is both client and supplier has both kinds of lines: only those of this view.
  const mine = (row: Api.PartnerDeposits) =>
    row.items.filter((item) => item.quantity.startsWith('-') === (show === 'theirs'));
  const known = kinds.data?.items ?? [];
  const columns: Column<Api.PartnerDeposits>[] = [
    {
      key: 'name',
      header: t(`list.${show}`),
      share: 3,
      cell: (row) => <bdi>{row.partnerName}</bdi>,
    },
    {
      key: 'code',
      header: t('list.code'),
      share: 1,
      cell: (row) => <Figure className="text-ink2">{row.partnerCode}</Figure>,
    },
    ...(known.length <= MOST_COLUMNS
      ? known.map((kind): Column<Api.PartnerDeposits> => ({
          key: kind.id,
          header: name(kind.nameFr, kind.nameAr),
          share: 1.2,
          figure: true,
          cell: (row) => {
            const held = mine(row).find((item) => item.returnableId === kind.id);
            return held && !isZero(held.quantity) ? (
              <Quantity value={sizeOf(held.quantity)} className="font-semibold" />
            ) : (
              <span className="text-ink3">–</span>
            );
          },
        }))
      : [
          {
            key: 'items',
            header: t('record.packaging'),
            share: 4,
            cell: (row: Api.PartnerDeposits) => (
              <span className="flex gap-x-3">
                {mine(row).map((item) => (
                  <span key={item.returnableId}>
                    <Quantity value={sizeOf(item.quantity)} className="font-semibold" />{' '}
                    {name(item.nameFr, item.nameAr)}
                  </span>
                ))}
              </span>
            ),
          },
        ]),
    {
      key: 'amount',
      header: t('list.deposit'),
      share: 1.4,
      figure: true,
      cell: (row) => <Amount value={sizeOf(sum(mine(row).map(({ amount }) => amount)))} />,
    },
  ];
  return (
    <PagedTable
      pages={list}
      minWidth={820}
      label={t(`view.${show}`)}
      columns={columns}
      rowKey={(row) => row.partnerId}
      rowHref={(row) => `${DEPOSITS}/${row.partnerId}`}
      empty={<EmptyState title={t(`none.${show}`)}>{t(`none.${show}Hint`)}</EmptyState>}
    />
  );
}

/** Empties come back at the gate: first who, then how many. */
function WhoReturns() {
  const t = useT();
  const [, navigate] = useLocation();
  const [who, setWho] = useState<'client' | 'supplier'>('client');
  const leave = () => {
    navigate(DEPOSITS);
  };
  const choose = ({ id }: { id: string }) => {
    navigate(`${DEPOSITS}/${id}?record`);
  };
  useShortcuts([{ combo: 'Escape', label: t('action.close'), run: leave }]);
  return (
    <LedgerPage
      title={t('record.new')}
      hint={t('record.whoHint')}
      filters={
        <Segmented<'client' | 'supplier'>
          label={t('list.partner')}
          value={who}
          options={[
            { value: 'client', label: t('record.client') },
            { value: 'supplier', label: t('record.supplier') },
          ]}
          onChange={setWho}
        />
      }
    >
      <div className="max-w-[620px]">
        {who === 'client' ? (
          <ClientPicker onChoose={choose} onLeave={leave} />
        ) : (
          <SupplierPicker onChoose={choose} onLeave={leave} />
        )}
      </div>
    </LedgerPage>
  );
}
