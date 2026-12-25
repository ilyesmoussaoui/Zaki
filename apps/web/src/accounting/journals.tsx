import { Chip, DateText, EmptyState, Figure, Lanes, SearchField, type Column } from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { useDeferredValue, useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { useApi, useApiPages } from '../api.js';
import { useSession } from '../session.js';
import { FilterSelect, LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { EntryPage } from './entry-page.js';
import { useT } from './messages.js';
import { Clip, ExportButton, Money } from './parts.js';
import { entryHref, JOURNALS } from './paths.js';
import { FactQueue } from './queue.js';
import { RangePicker, useRange, WithBooks, type Books } from './range.js';

export function Journals() {
  const [, params] = useRoute(`${JOURNALS}/:id`);
  return (
    <WithBooks>
      {(books) =>
        params ? (
          <EntryPage key={params.id} id={params.id} books={books} />
        ) : (
          <JournalPage books={books} />
        )
      }
    </WithBooks>
  );
}

type View = 'posted' | 'draft' | 'waiting';
const EVERY = '';

function JournalPage({ books }: { books: Books }) {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [view, setView] = useState<View>(() =>
    new URLSearchParams(window.location.search).get('view') === 'waiting' ? 'waiting' : 'posted',
  );
  const [range, setRange] = useRange(books);
  const [journalId, setJournalId] = useState(EVERY);
  const [typed, setTyped] = useState('');
  const q = useDeferredValue(typed.trim());
  const waiting = useApi(api.accountingFacts.list, { query: { limit: 1 } });

  const months = books.years
    .flatMap(({ periods }) => periods)
    .filter(({ startsOn, endsOn }) => startsOn >= range.from && endsOn <= range.to);
  const drafts = months.reduce((total, month) => total + month.drafts, 0);
  const entries = months.reduce((total, month) => total + month.entries, 0);
  const queued = waiting.data && waiting.data.pending + waiting.data.failed;

  return (
    <LedgerPage
      title={t('journals.title')}
      action={
        <div className="flex flex-wrap items-center gap-3">
          <RangePicker books={books} range={range} onChange={setRange} />
          <ExportButton kind="entries" range={range} />
        </div>
      }
    >
      <Lanes<View>
        label={t('journals.lanes')}
        value={view}
        onChange={setView}
        lanes={[
          { key: 'posted', label: t('journals.posted'), amount: String(entries) },
          { key: 'draft', label: t('journals.drafts'), amount: String(drafts) },
          {
            key: 'waiting',
            label: t('journals.waiting'),
            amount: queued === undefined ? '–' : String(queued),
            ...(waiting.data?.failed ? { tone: 'bad' as const } : {}),
          },
        ]}
      />
      {view === 'waiting' ? (
        <FactQueue books={books} />
      ) : (
        <>
          <div className="my-4 flex flex-wrap items-center gap-3">
            <SearchField label={t('journals.search')} value={typed} onChange={setTyped} />
            <FilterSelect
              label={t('col.journal')}
              value={journalId}
              options={[
                { value: EVERY, label: t('journals.all') },
                ...books.journals.map((journal) => ({
                  value: journal.id,
                  label: `${journal.code} ${name(journal.nameFr, journal.nameAr)}`,
                })),
              ]}
              onChange={setJournalId}
            />
          </div>
          <EntryList
            query={{
              status: view === 'draft' ? 'DRAFT' : 'POSTED',
              from: range.from,
              to: range.to,
              ...(journalId === EVERY ? {} : { journalId }),
              ...(q ? { q } : {}),
            }}
          />
        </>
      )}
      {view !== 'waiting' && can(api.journalEntries.create) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            navigate(`${JOURNALS}/new`);
          }}
        >
          {t('journals.new')}
        </PrimaryAction>
      )}
    </LedgerPage>
  );
}

function EntryList({
  query,
}: {
  query: {
    status: 'DRAFT' | 'POSTED';
    from: string;
    to: string;
    journalId?: string;
    q?: string;
  };
}) {
  const t = useT();
  const pages = useApiPages(api.journalEntries.list, { query });
  const columns: Column<Api.JournalEntrySummary>[] = [
    {
      key: 'number',
      header: t('col.number'),
      share: 1.9,
      cell: (row) =>
        row.number ? <Figure>{row.number}</Figure> : <Chip>{t('journals.draft')}</Chip>,
    },
    {
      key: 'date',
      header: t('col.date'),
      share: 1,
      cell: (row) => <DateText value={row.date} />,
    },
    {
      key: 'source',
      header: t('col.source'),
      share: 1.2,
      cell: (row) => <span className="text-ink2">{t(`source.${row.source}`)}</span>,
    },
    {
      key: 'reference',
      header: t('col.reference'),
      share: 1.6,
      cell: (row) => row.reference && <Figure>{row.reference}</Figure>,
    },
    {
      key: 'label',
      header: t('col.label'),
      share: 3.4,
      cell: (row) => <Clip>{row.label}</Clip>,
    },
    {
      key: 'total',
      header: t('col.amount'),
      figure: true,
      share: 1.4,
      cell: (row) => <Money value={row.total} />,
    },
  ];
  return (
    <PagedTable
      pages={pages}
      minWidth={940}
      label={t('journals.title')}
      columns={columns}
      rowKey={(row) => row.id}
      rowHref={(row) => entryHref(row.id)}
      empty={<EmptyState title={t('journals.none')}>{t('journals.noneHint')}</EmptyState>}
    />
  );
}
