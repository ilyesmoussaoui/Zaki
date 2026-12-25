import {
  Button,
  Chip,
  DateField,
  DateText,
  Dialog,
  ErrorNotice,
  Facts,
  Figure,
  GoLink,
  InstantText,
  LoadingLine,
  NetPanel,
  TextAreaField,
  useShortcuts,
  useToast,
  Workspace,
  Box,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { algiersDate, formatAmount } from '@zaki/i18n';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import { useSession } from '../session.js';
import { BookTable } from './book-table.js';
import { EntryEditor } from './entry-editor.js';
import { useT } from './messages.js';
import { Clip, AccountName, Money } from './parts.js';
import { entryHref, JOURNALS, ledgerHref } from './paths.js';
import type { Books } from './range.js';

export const AFTER_ENTRY = [
  api.journalEntries.list,
  api.journalEntries.get,
  api.accountingPeriods.years,
  api.accountingControls.get,
  api.accountLedger.get,
  api.trialBalance.get,
  api.trialBalance.partners,
  api.lettering.lines,
  api.lettering.partners,
  api.financialStatements.get,
];

/** Back to the page the entry was opened from, which may be the ledger or the balance. */
export function useLeave() {
  const [, navigate] = useLocation();
  return () => {
    if (window.history.length > 1 && window.history.state !== null) window.history.back();
    else navigate(JOURNALS);
  };
}

export function EntryPage({ id, books }: { id: string; books: Books }) {
  const { can } = useSession();
  const isNew = id === 'new';
  const query = useApi(api.journalEntries.get, { params: { id } }, { enabled: !isNew });
  if (isNew) return <EntryEditor books={books} />;
  if (query.data) {
    return query.data.status === 'DRAFT' && can(api.journalEntries.update) ? (
      <EntryEditor key={query.data.id} books={books} entry={query.data} />
    ) : (
      <EntryView entry={query.data} />
    );
  }
  return (
    <div className="flex-1 bg-sheet">
      <LoadingLine active={query.isFetching} />
      {query.error && (
        <ErrorNotice className="m-5" error={query.error} onRetry={() => void query.refetch()} />
      )}
    </div>
  );
}

function EntryView({ entry }: { entry: Api.JournalEntry }) {
  const t = useT();
  const { can } = useSession();
  const leave = useLeave();
  const [reversing, setReversing] = useState(false);
  useShortcuts([{ combo: 'Escape', label: t('action.close'), run: leave }]);
  const mayReverse =
    entry.status === 'POSTED' &&
    !entry.reversedBy &&
    !entry.reverses &&
    can(api.journalEntries.reverse);
  const hasDue = entry.lines.some(({ dueDate }) => dueDate !== null);
  const link = (other: { id: string; number: string | null }) => (
    <GoLink href={entryHref(other.id)}>
      <Figure>{other.number}</Figure>
    </GoLink>
  );
  return (
    <Workspace
      aside={
        <>
          <Box title={t('periods.status')}>
            <Facts
              items={[
                { label: t('col.source'), value: t(`source.${entry.source}`) },
                {
                  label: t('entry.author'),
                  value: <bdi>{entry.createdBy ?? t('entry.automatic')}</bdi>,
                },
                ...(entry.postedAt
                  ? [{ label: t('entry.postedBy'), value: <InstantText value={entry.postedAt} /> }]
                  : []),
                ...(entry.documentDate
                  ? [
                      {
                        label: (
                          <>
                            {t('entry.documentDate')}
                            <span className="block text-label">{t('entry.documentDateHint')}</span>
                          </>
                        ),
                        value: <DateText value={entry.documentDate} />,
                      },
                    ]
                  : []),
                ...(entry.reverses
                  ? [{ label: t('entry.reverses'), value: link(entry.reverses) }]
                  : []),
                ...(entry.reversedBy
                  ? [{ label: t('entry.reversedBy'), value: link(entry.reversedBy) }]
                  : []),
              ]}
            />
            {mayReverse && (
              <Button
                className="mt-4 w-full"
                onClick={() => {
                  setReversing(true);
                }}
              >
                {t('entry.reverse')}
              </Button>
            )}
          </Box>
          <NetPanel tone="even" label={t('entry.balanced')} below={t('dza')}>
            {formatAmount(entry.total)}
          </NetPanel>
        </>
      }
    >
      <div className="px-6 pt-5 pb-4">
        <h1 className="text-title">
          <Figure>{entry.number ?? t('entry.draft')}</Figure>
        </h1>
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          <DateText value={entry.date} className="font-semibold" />
          <span>
            <bdi>{entry.label}</bdi>
          </span>
          {entry.reference && <Figure className="text-ink2">{entry.reference}</Figure>}
          <Chip tone={entry.reversedBy ? 'warn' : entry.status === 'POSTED' ? 'ok' : 'mute'}>
            {t(
              entry.reversedBy
                ? 'entry.reversed'
                : entry.status === 'POSTED'
                  ? 'entry.posted'
                  : 'journals.draft',
            )}
          </Chip>
        </div>
      </div>
      <div className="px-6 pb-8">
        <BookTable
          label={t('entry.lines')}
          rows={entry.lines}
          rowKey={(line) => line.id}
          rowHref={(line) => ledgerHref(line.account.code)}
          minWidth={760}
          columns={[
            {
              key: 'account',
              header: t('col.account'),
              share: 3.4,
              cell: (line) => <AccountName account={line.account} />,
              foot: t('col.total'),
            },
            {
              key: 'partner',
              header: t('col.partner'),
              share: 2.2,
              cell: (line) => line.partner && <Clip>{line.partner.name}</Clip>,
            },
            ...(hasDue
              ? [
                  {
                    key: 'due',
                    header: t('col.due'),
                    share: 1.1,
                    cell: (line: Api.JournalEntry['lines'][number]) =>
                      line.dueDate && <DateText value={line.dueDate} />,
                  },
                ]
              : []),
            {
              key: 'letter',
              header: t('col.letter'),
              share: 0.6,
              cell: (line) => line.letter && <Figure>{line.letter}</Figure>,
            },
            {
              key: 'debit',
              header: t('side.debit'),
              figure: true,
              opens: true,
              share: 1.4,
              cell: (line) => <Money value={line.debit} />,
              foot: <Money value={entry.total} />,
            },
            {
              key: 'credit',
              header: t('side.credit'),
              figure: true,
              opens: true,
              share: 1.4,
              cell: (line) => <Money value={line.credit} />,
              foot: <Money value={entry.total} />,
            },
          ]}
        />
      </div>
      {reversing && (
        <ReverseDialog
          entry={entry}
          onClose={() => {
            setReversing(false);
          }}
        />
      )}
    </Workspace>
  );
}

function ReverseDialog({ entry, onClose }: { entry: Api.JournalEntry; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [, navigate] = useLocation();
  const [date, setDate] = useState(() => algiersDate(new Date()));
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const body = { date, reason: reason.trim() };
  const reverse = useAction(api.journalEntries.reverse, {
    refresh: AFTER_ENTRY,
    onDone: (created) => {
      toast(t('entry.done', { number: created.number ?? '' }));
      onClose();
      navigate(entryHref(created.id));
    },
  });
  const problems = api.journalEntries.reverse.body.safeParse(body);
  const wrong = (field: string) =>
    tried && !problems.success && problems.error.issues.some(({ path }) => path[0] === field);
  return (
    <Dialog
      title={t('entry.reverseTitle', { number: entry.number ?? '' })}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (problems.success) reverse.mutate({ params: { id: entry.id }, body });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={reverse.isPending}>
            {t('entry.reverse')}
          </Button>
        </>
      }
    >
      {reverse.error && <ErrorNotice error={reverse.error} />}
      <p>{t('entry.reverseText')}</p>
      <DateField
        className="max-w-[200px]"
        label={t('entry.reverseDate')}
        value={date}
        error={wrong('date') ? t('field.invalid') : undefined}
        onChange={setDate}
      />
      <TextAreaField
        label={t('field.reason')}
        hint={t('field.reasonHint')}
        autoFocus
        maxLength={500}
        value={reason}
        error={wrong('reason') ? t('field.tooShort', { min: 5 }) : undefined}
        onChange={(event) => {
          setReason(event.target.value);
        }}
      />
    </Dialog>
  );
}
