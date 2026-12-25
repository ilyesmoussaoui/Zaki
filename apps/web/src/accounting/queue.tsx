import {
  Button,
  Chip,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  LoadingLine,
  Notice,
  useToast,
  type Column,
} from '@zaki/ui';
import { api, ERRORS, type api as Api, type ErrorCode } from '@zaki/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { keyOf } from '@zaki/ui/data';
import { useState } from 'react';
import { call, useAction, useApi, useApiPages } from '../api.js';
import { sum } from '../decimal.js';
import { useSession } from '../session.js';
import { PagedTable } from '../shared/ledger.js';
import { ReasonDialog } from '../shared/reason-dialog.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { BookTable } from './book-table.js';
import { useT } from './messages.js';
import { Clip, AccountName, Money } from './parts.js';
import type { Books } from './range.js';

const AFTER_POSTING = [
  api.accountingFacts.list,
  api.accountingPeriods.years,
  api.journalEntries.list,
  api.accountingControls.get,
  api.trialBalance.get,
  api.accountLedger.get,
];
const isErrorCode = (code: string): code is ErrorCode => code in ERRORS;

/** Validated operations without an entry yet, and what holds the blocked ones back. */
export function FactQueue({ books }: { books: Books }) {
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const { can } = useSession();
  const [open, setOpen] = useState<{ fact: Api.AccountingFact; skip: boolean } | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const pages = useApiPages(api.accountingFacts.list, { query: { view: 'waiting' } });
  const mayPost = can(api.accountingFacts.post);

  const problemText = ({ problem }: Api.AccountingFact) =>
    problem &&
    t.fromServer(
      `errors.${isErrorCode(problem.code) ? problem.code : 'server.unexpected'}`,
      problem.params,
    );
  const refresh = () =>
    Promise.all(
      AFTER_POSTING.map((endpoint) => client.invalidateQueries({ queryKey: keyOf(endpoint) })),
    );
  const report = (posted: number, failed: number) => {
    toast(t('queue.posted', { count: posted }));
    if (failed > 0) toast(t('queue.left', { count: failed }), 'bad');
  };
  /** The API takes 200 at a time. Stops when a round posts nothing more. */
  const postAll = async () => {
    setRunning(true);
    setError(null);
    let posted = 0;
    try {
      let last: { posted: number; failed: number; remaining: number };
      do {
        last = await call(api.accountingFacts.post, { body: {} });
        posted += last.posted;
      } while (last.posted > 0 && last.remaining > last.failed);
      report(posted, last.failed);
    } catch (failure) {
      setError(failure);
    } finally {
      await refresh();
      setRunning(false);
    }
  };
  const postOne = useAction(api.accountingFacts.post, {
    refresh: AFTER_POSTING,
    onDone: ({ posted, failed }) => {
      setOpen(null);
      report(posted, failed);
    },
  });
  const skip = useAction(api.accountingFacts.skip, {
    refresh: AFTER_POSTING,
    onDone: () => {
      setOpen(null);
    },
  });

  const columns: Column<Api.AccountingFact>[] = [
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
      cell: (row) => t(`source.${row.source}`),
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
      share: 4,
      cell: (row) => (
        <span className="block min-w-0 leading-tight">
          <span className="block truncate">
            <Clip>{row.label}</Clip>
          </span>
          {row.problem && (
            <span className="block truncate text-label text-stamp" title={problemText(row) ?? ''}>
              {problemText(row)}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'status',
      header: t('periods.status'),
      share: 1.1,
      cell: (row) => (
        <Chip tone={row.status === 'FAILED' ? 'bad' : 'mute'}>
          {t(row.status === 'FAILED' ? 'queue.failed' : 'queue.pending')}
        </Chip>
      ),
    },
    {
      key: 'look',
      header: <span className="sr-only">{t('queue.look')}</span>,
      share: 1.4,
      pinned: true,
      cell: (row) => (
        <span className="flex justify-end">
          <Button
            variant="quiet"
            onClick={() => {
              setOpen({ fact: row, skip: false });
            }}
          >
            {t('queue.look')}
          </Button>
        </span>
      ),
    },
  ];
  return (
    <div className="mt-4 grid grid-cols-1 gap-4">
      {!books.autoPosting && (
        <Notice tone="info" title={t('queue.autoOff')}>
          {t('queue.autoOffHint')}
        </Notice>
      )}
      {error != null && <ErrorNotice error={error} />}
      <PagedTable
        pages={pages}
        minWidth={940}
        label={t('journals.waiting')}
        columns={columns}
        rowKey={(row) => row.id}
        empty={<EmptyState title={t('queue.none')}>{t('queue.noneHint')}</EmptyState>}
      />
      {mayPost && (pages.items?.length ?? 0) > 0 && (
        <PrimaryAction busy={running} onRun={() => void postAll()}>
          {t('queue.postAll')}
        </PrimaryAction>
      )}
      {open && !open.skip && (
        <FactDialog
          fact={open.fact}
          problem={problemText(open.fact)}
          busy={postOne.isPending}
          error={postOne.error}
          onClose={() => {
            setOpen(null);
          }}
          {...(mayPost
            ? {
                onPost: () => {
                  postOne.mutate({ body: { ids: [open.fact.id] } });
                },
                onSkip: () => {
                  setOpen({ ...open, skip: true });
                },
              }
            : {})}
        />
      )}
      {open?.skip && (
        <ReasonDialog
          title={t('queue.skipTitle')}
          confirm={t('queue.skip')}
          danger
          busy={skip.isPending}
          error={skip.error}
          onConfirm={(reason) => {
            skip.mutate({ params: { id: open.fact.id }, body: { reason } });
          }}
          onClose={() => {
            setOpen(null);
          }}
        >
          <p>{t('queue.skipText')}</p>
        </ReasonDialog>
      )}
    </div>
  );
}

function FactDialog({
  fact,
  problem,
  busy,
  error,
  onPost,
  onSkip,
  onClose,
}: {
  fact: Api.AccountingFact;
  problem: string | null;
  busy: boolean;
  error: unknown;
  onPost?: () => void;
  onSkip?: () => void;
  onClose: () => void;
}) {
  const t = useT();
  const preview = useApi(api.accountingFacts.preview, { params: { id: fact.id } });
  const lines = preview.data?.lines.map((line, index) => ({ ...line, index }));
  return (
    <Dialog
      wide
      title={t('queue.preview')}
      onClose={onClose}
      {...(onPost ? { onSubmit: onPost } : {})}
      footer={
        <>
          {onSkip && (
            <Button variant="danger" className="me-auto" onClick={onSkip}>
              {t('queue.skip')}
            </Button>
          )}
          <Button onClick={onClose}>{t('action.close')}</Button>
          {onPost && (
            <Button type="submit" variant="primary" busy={busy}>
              {t('queue.post')}
            </Button>
          )}
        </>
      }
    >
      <p>
        <bdi>{fact.label}</bdi>{' '}
        <span className="text-ink2">
          <DateText value={preview.data?.date ?? fact.date} />
        </span>
      </p>
      {problem && <Notice tone="bad" title={problem} />}
      {error != null && <ErrorNotice error={error} />}
      {preview.error ? (
        !problem && <ErrorNotice error={preview.error} />
      ) : lines ? (
        <BookTable
          label={t('queue.preview')}
          minWidth={560}
          rows={lines}
          rowKey={(line) => String(line.index)}
          columns={[
            {
              key: 'account',
              header: t('col.account'),
              share: 4,
              cell: (line) => (
                <>
                  <AccountName account={line.account} />
                  {line.partnerName && (
                    <span className="ms-2 text-ink2">
                      <bdi>{line.partnerName}</bdi>
                    </span>
                  )}
                </>
              ),
              foot: t('col.total'),
            },
            {
              key: 'debit',
              header: t('side.debit'),
              figure: true,
              share: 1.3,
              cell: (line) => <Money value={line.debit} />,
              foot: <Money value={sum(lines.map(({ debit }) => debit))} />,
            },
            {
              key: 'credit',
              header: t('side.credit'),
              figure: true,
              share: 1.3,
              cell: (line) => <Money value={line.credit} />,
              foot: <Money value={sum(lines.map(({ credit }) => credit))} />,
            },
          ]}
        />
      ) : (
        <LoadingLine active />
      )}
    </Dialog>
  );
}
