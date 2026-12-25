import { EmptyState, Figure, SearchField, type Column } from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { useDeferredValue, useState } from 'react';
import { useApiPages } from '../api.js';
import { useSession } from '../session.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { DIRECTORY } from './directory.js';
import { useT } from './messages.js';
import { VerificationChip } from './status.js';
import { numberOf, VerifyDialog, type NumberKind } from './verify.js';

/** The clients whose RC or NIF still has to be looked up. A checked one leaves the list. */
export function Verifications() {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [typed, setTyped] = useState('');
  const [open, setOpen] = useState<{ client: Api.ClientSummary; kind: NumberKind } | null>(null);
  const q = useDeferredValue(typed.trim());
  const list = useApiPages(api.clients.list, {
    query: { verification: 'DUE', ...(q ? { q } : {}) },
  });
  const mayVerify = can(api.clients.verify);
  const numberColumn = (kind: NumberKind): Column<Api.ClientSummary> => ({
    key: kind,
    header: kind,
    share: 3,
    cell: (row) => {
      const { value, state } = numberOf(row, kind);
      return (
        <span className="relative z-1 flex items-center gap-2.5">
          <Figure className="min-w-[136px]">{value ?? '–'}</Figure>
          <VerificationChip state={state} />
          {mayVerify && value && state !== 'VERIFIED' && (
            <button
              type="button"
              className="font-medium text-carbon underline underline-offset-3"
              onClick={() => {
                setOpen({ client: row, kind });
              }}
            >
              {t('verify.do')}
            </button>
          )}
        </span>
      );
    },
  });
  const columns: Column<Api.ClientSummary>[] = [
    {
      key: 'name',
      header: t('field.legalName'),
      share: 2.4,
      cell: (row) => <bdi>{name(row.legalName, row.legalNameAr)}</bdi>,
    },
    numberColumn('RC'),
    numberColumn('NIF'),
  ];
  return (
    <LedgerPage
      title={t('verifications.title')}
      hint={t('verifications.hint')}
      filters={<SearchField label={t('list.search')} value={typed} onChange={setTyped} />}
    >
      <PagedTable
        pages={list}
        minWidth={980}
        label={t('verifications.title')}
        columns={columns}
        rowKey={(row) => row.id}
        rowHref={(row) => `${DIRECTORY}/${row.id}`}
        empty={
          <EmptyState title={t(q ? 'list.none' : 'verifications.none')}>
            {t(q ? 'list.noneHint' : 'verifications.noneHint')}
          </EmptyState>
        }
      />
      {open && (
        <VerifyDialog
          client={open.client}
          kind={open.kind}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
    </LedgerPage>
  );
}
