import {
  Amount,
  Box,
  Button,
  DateField,
  Dialog,
  EntryGrid,
  ErrorNotice,
  Figure,
  Highlight,
  Line,
  Lookup,
  NetPanel,
  SelectField,
  TextField,
  useCellFocus,
  useShortcuts,
  useToast,
  Workspace,
  type EntryColumn,
} from '@zaki/ui';
import { api, type api as Api, type BodyOf } from '@zaki/contracts';
import { algiersDate, formatAmount, parseDecimalInput } from '@zaki/i18n';
import { useDeferredValue, useRef, useState } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import { isNegative, isPositive, isZero, subtract, sum, typing } from '../decimal.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { AFTER_ENTRY, useLeave } from './after-entry.js';
import { useT } from './messages.js';
import { AccountName, AccountPicker, Money } from './parts.js';
import { entryHref, JOURNALS } from './paths.js';
import type { Books } from './range.js';

type Partner = NonNullable<Api.JournalEntry['lines'][number]['partner']>;
interface DraftLine {
  readonly key: string;
  readonly account: Api.AccountRef;
  readonly partner: Partner | null;
  readonly label: string | null;
  readonly debit: string;
  readonly credit: string;
}
const NOTHING = '0.0000';
/** 40 and 41 are the accounts of suppliers and clients: every line names one. */
const needsPartner = ({ code }: Api.AccountRef) => /^4[01]/.test(code);
const magnitude = (value: string) => value.replace(/^-/, '');

/** An entry typed by hand. The gap between both sides stays in sight until it is closed. */
export function EntryEditor({ books, entry }: { books: Books; entry?: Api.JournalEntry }) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const leavePage = useLeave();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const nextKey = useRef(1);
  const [journalId, setJournalId] = useState(
    entry?.journalId ??
      books.journals.find(({ code }) => code === 'OD')?.id ??
      books.journals[0]?.id ??
      '',
  );
  const [date, setDate] = useState(entry?.date ?? algiersDate(new Date()));
  const [reference, setReference] = useState(entry?.reference ?? '');
  const [label, setLabel] = useState(entry?.label ?? '');
  const [lines, setLines] = useState<readonly DraftLine[]>(() =>
    (entry?.lines ?? []).map((line) => ({
      key: line.id,
      account: line.account,
      partner: line.partner,
      label: line.label,
      debit: line.debit,
      credit: line.credit,
    })),
  );
  const [dirty, setDirty] = useState(false);
  const [tried, setTried] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const [open, setOpen] = useState<'post' | 'leave' | 'remove' | { partnerOf: string } | null>(
    null,
  );
  const adder = useRef<HTMLInputElement>(null);
  const { container, focusCell } = useCellFocus();

  /** Once the dialog is gone: until then the page under it takes no focus. */
  const focusLater = (row: string, column: string) => {
    setTimeout(() => {
      focusCell(row, column);
    });
  };

  const debit = sum(lines.map((line) => line.debit));
  const credit = sum(lines.map((line) => line.credit));
  const gap = subtract(debit, credit);
  const complete =
    lines.length >= 2 &&
    lines.every(
      (line) =>
        (isPositive(line.debit) || isPositive(line.credit)) &&
        (line.partner !== null || !needsPartner(line.account)),
    );

  const body: BodyOf<typeof api.journalEntries.create> = {
    journalId,
    date,
    reference: reference.trim() || null,
    label: label.trim(),
    lines: lines.map((line) => ({
      accountId: line.account.id,
      partnerId: line.partner?.id ?? null,
      label: line.label?.trim() || null,
      ...(isPositive(line.debit) ? { debit: line.debit } : { credit: line.credit }),
    })),
  };
  const checked = api.journalEntries.create.body.safeParse(body);
  const wrong = (field: string) =>
    tried && !checked.success && checked.error.issues.some(({ path }) => path[0] === field);

  const create = useAction(api.journalEntries.create, { refresh: AFTER_ENTRY });
  const update = useAction(api.journalEntries.update, { refresh: AFTER_ENTRY });
  const post = useAction(api.journalEntries.post, { refresh: AFTER_ENTRY });
  const remove = useAction(api.journalEntries.remove, {
    refresh: AFTER_ENTRY,
    onDone: () => {
      toast(t('entry.removed'));
      navigate(JOURNALS, { replace: true });
    },
  });
  const failure = create.error ?? update.error ?? post.error;
  const busy = create.isPending || update.isPending || post.isPending;

  const change = (next: readonly DraftLine[]) => {
    setLines(next);
    setDirty(true);
  };
  const patch = (key: string, part: Partial<DraftLine>) => {
    change(lines.map((line) => (line.key === key ? { ...line, ...part } : line)));
  };
  const addLine = (account: Api.GlAccount) => {
    const key = `new-${nextKey.current++}`;
    // Offers what is missing: the last line of most entries is exactly that.
    const side = isNegative(gap)
      ? { debit: magnitude(gap), credit: NOTHING }
      : isPositive(gap)
        ? { debit: NOTHING, credit: gap }
        : { debit: NOTHING, credit: NOTHING };
    change([...lines, { key, account, partner: null, label: null, ...side }]);
    if (needsPartner(account)) setOpen({ partnerOf: key });
    else focusCell(key, isPositive(side.credit) ? 'credit' : 'debit');
  };
  const fill = () => {
    const line = lines.find(({ key }) => key === current) ?? lines.at(-1);
    if (!line || isZero(gap)) return;
    const left = subtract(subtract(line.debit, line.credit), gap);
    patch(
      line.key,
      isNegative(left)
        ? { debit: NOTHING, credit: magnitude(left) }
        : { debit: left, credit: NOTHING },
    );
  };

  /** The draft as the server now holds it, or nothing when something is wrong. */
  const store = async (): Promise<Api.JournalEntry | null> => {
    setTried(true);
    if (!checked.success || !complete) return null;
    try {
      if (!entry) return await create.mutateAsync({ body });
      if (!dirty) return entry;
      return await update.mutateAsync({
        params: { id: entry.id },
        body: { ...body, version: entry.version },
      });
    } catch {
      // Shown above the form.
      return null;
    }
  };
  const save = async () => {
    const saved = await store();
    if (!saved) return;
    setDirty(false);
    toast(t('entry.saved'));
    if (!entry) navigate(entryHref(saved.id), { replace: true });
  };
  const validate = async () => {
    setOpen(null);
    const saved = await store();
    if (!saved) return;
    try {
      const done = await post.mutateAsync({
        params: { id: saved.id },
        body: { version: saved.version },
      });
      toast(t('entry.done', { number: done.number ?? '' }));
    } catch {
      // The draft is kept and the refusal is shown above it.
    }
    if (!entry) navigate(entryHref(saved.id), { replace: true });
  };
  const leave = () => {
    if (dirty) setOpen('leave');
    else leavePage();
  };
  const mayPost = can(api.journalEntries.post);
  useShortcuts([
    ...(isZero(gap) || lines.length === 0
      ? []
      : [{ combo: 'F8', label: t('entry.fill'), run: fill }]),
    ...(mayPost ? [{ combo: 'Ctrl+S', label: t('entry.save'), run: () => void save() }] : []),
    { combo: 'Escape', label: t('action.close'), run: leave },
  ]);

  const numberOf = (line: DraftLine) => String(lines.indexOf(line) + 1);
  const amountColumn = (side: 'debit' | 'credit'): EntryColumn<DraftLine> => ({
    key: side,
    header: t(`side.${side}`),
    figure: true,
    share: 1.5,
    cell: (line) => <Money value={line[side]} />,
    edit: {
      label: (line) =>
        t(side === 'debit' ? 'entry.lineDebit' : 'entry.lineCredit', { line: numberOf(line) }),
      value: (line) => (isZero(line[side]) ? '' : typing(line[side])),
      numeric: true,
      commit: (line, typed) => {
        const amount = typed.trim() === '' ? NOTHING : parseDecimalInput(typed);
        if (amount === null || isNegative(amount)) return false;
        const value = sum([amount]);
        const other = side === 'debit' ? 'credit' : 'debit';
        patch(line.key, { [side]: value, ...(isZero(value) ? {} : { [other]: NOTHING }) });
        return true;
      },
    },
  });
  const columns: EntryColumn<DraftLine>[] = [
    {
      key: 'account',
      header: t('col.account'),
      share: 3,
      cell: (line) => <AccountName account={line.account} />,
    },
    {
      key: 'partner',
      header: t('col.partner'),
      share: 2,
      cell: (line) =>
        line.partner ? (
          <bdi>{line.partner.name}</bdi>
        ) : needsPartner(line.account) ? (
          <span className={tried ? 'text-stamp' : 'text-carbon'}>{t('entry.partnerNeeded')}</span>
        ) : null,
      pick: {
        label: (line) => t('entry.linePartner', { line: numberOf(line) }),
        enabled: (line) => needsPartner(line.account),
        open: (line) => {
          setOpen({ partnerOf: line.key });
        },
      },
    },
    amountColumn('debit'),
    amountColumn('credit'),
    {
      key: 'label',
      header: t('col.label'),
      share: 2.2,
      cell: (line) =>
        line.label ? <bdi>{line.label}</bdi> : <span className="text-ink3">{label}</span>,
      edit: {
        label: (line) => t('entry.lineLabel', { line: numberOf(line) }),
        value: (line) => line.label ?? '',
        commit: (line, typed) => {
          const text = typed.trim();
          if (text.length === 1) return false;
          patch(line.key, { label: text || null });
          return true;
        },
      },
    },
  ];
  const even = isZero(gap) && lines.length > 0;
  const partnerOf = open !== null && typeof open === 'object' ? open.partnerOf : null;
  return (
    <Workspace
      aside={
        <>
          <Box title={t('entry.lines')}>
            <Line label={t('side.debit')}>
              <Amount value={debit} />
            </Line>
            <Line label={t('side.credit')}>
              <Amount value={credit} />
            </Line>
            {tried && !complete && (
              <p role="alert" className="mt-2 text-stamp">
                {t('entry.incomplete')}
              </p>
            )}
            <p className="mt-2 text-label text-ink2">{t('entry.keys')}</p>
          </Box>
          <Box>
            <div className="grid gap-2">
              {mayPost && (
                <Button combo="Ctrl+S" busy={busy} onClick={() => void save()}>
                  {t('entry.save')}
                </Button>
              )}
              {entry && can(api.journalEntries.remove) && (
                <Button
                  variant="danger"
                  onClick={() => {
                    setOpen('remove');
                  }}
                >
                  {t('entry.remove')}
                </Button>
              )}
            </div>
          </Box>
          <NetPanel
            tone={even ? 'even' : lines.length === 0 ? 'net' : 'gap'}
            label={t(even ? 'entry.balanced' : 'entry.gap')}
            below={
              even
                ? t('dza')
                : t(
                    lines.length === 0
                      ? 'entry.empty'
                      : isNegative(gap)
                        ? 'entry.gapDebit'
                        : 'entry.gapCredit',
                  )
            }
          >
            {formatAmount(even ? debit : magnitude(gap))}
          </NetPanel>
        </>
      }
    >
      <div className="px-5 pt-5 pb-4">
        <h1 className="text-title">{t(entry ? 'entry.draft' : 'entry.new')}</h1>
        {failure && <ErrorNotice className="mt-3" error={failure} />}
        <div className="mt-4 grid gap-x-4 gap-y-3 min-[700px]:grid-cols-[1.2fr_minmax(118px,0.8fr)_0.9fr_2.2fr]">
          <SelectField
            label={t('col.journal')}
            value={journalId}
            options={books.journals
              .filter(({ kind }) => kind !== 'OPENING' && kind !== 'CLOSING')
              .map((journal) => ({
                value: journal.id,
                label: `${journal.code} ${name(journal.nameFr, journal.nameAr)}`,
              }))}
            onChange={(value) => {
              setJournalId(value);
              setDirty(true);
            }}
          />
          <DateField
            label={t('col.date')}
            value={date}
            error={wrong('date') ? t('field.invalid') : undefined}
            onChange={(value) => {
              setDate(value);
              setDirty(true);
            }}
          />
          <TextField
            label={t('col.reference')}
            optional
            code
            autoComplete="off"
            maxLength={120}
            value={reference}
            onChange={(event) => {
              setReference(event.target.value);
              setDirty(true);
            }}
          />
          <TextField
            label={t('col.label')}
            dir="auto"
            autoFocus={!entry}
            autoComplete="off"
            maxLength={240}
            value={label}
            error={wrong('label') ? t('field.required') : undefined}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return;
              event.preventDefault();
              adder.current?.focus();
            }}
            onChange={(event) => {
              setLabel(event.target.value);
              setDirty(true);
            }}
          />
        </div>
      </div>
      <div className="pb-8">
        <EntryGrid
          label={t('entry.lines')}
          columns={columns}
          rows={lines}
          rowKey={(line) => line.key}
          container={container}
          minWidth={880}
          rowTone={(line) =>
            tried && isZero(line.debit) && isZero(line.credit) ? 'bad' : undefined
          }
          onCurrent={(line) => {
            setCurrent(line?.key ?? null);
          }}
          onRemove={(line) => {
            change(lines.filter((other) => other !== line));
          }}
          onEnd={() => {
            adder.current?.focus();
          }}
          entry={
            <div className="px-5 py-0.5">
              <AccountPicker label={t('entry.addLine')} inputRef={adder} onChoose={addLine} />
            </div>
          }
        />
      </div>
      <PrimaryAction
        busy={busy}
        onRun={() => {
          if (!mayPost) {
            void save();
            return;
          }
          setTried(true);
          if (checked.success && complete && even) setOpen('post');
        }}
      >
        {t(mayPost ? 'entry.post' : 'entry.save')}
      </PrimaryAction>
      {open === 'post' && (
        <ConfirmDialog
          title={t('entry.postTitle')}
          confirm={t('entry.post')}
          busy={busy}
          onConfirm={() => void validate()}
          onClose={() => {
            setOpen(null);
          }}
        >
          <p>{t('entry.postText')}</p>
        </ConfirmDialog>
      )}
      {open === 'leave' && (
        <ConfirmDialog
          title={t('entry.leave')}
          confirm={t('entry.leaveConfirm')}
          danger
          onConfirm={leavePage}
          onClose={() => {
            setOpen(null);
          }}
        >
          <p>{t('entry.leaveText')}</p>
        </ConfirmDialog>
      )}
      {open === 'remove' && entry && (
        <ConfirmDialog
          title={t('entry.remove')}
          confirm={t('entry.remove')}
          danger
          busy={remove.isPending}
          error={remove.error}
          onConfirm={() => {
            remove.mutate({ params: { id: entry.id } });
          }}
          onClose={() => {
            setOpen(null);
          }}
        >
          <p>{t('entry.removeText')}</p>
        </ConfirmDialog>
      )}
      {partnerOf && (
        <PartnerDialog
          onChoose={(partner) => {
            const line = lines.find(({ key }) => key === partnerOf);
            patch(partnerOf, { partner });
            setOpen(null);
            focusLater(partnerOf, line && isPositive(line.credit) ? 'credit' : 'debit');
          }}
          onClose={() => {
            setOpen(null);
            focusLater(partnerOf, 'debit');
          }}
        />
      )}
    </Workspace>
  );
}

function PartnerDialog({
  onChoose,
  onClose,
}: {
  onChoose: (partner: Partner) => void;
  onClose: () => void;
}) {
  const t = useT();
  const [typed, setTyped] = useState('');
  const q = useDeferredValue(typed.trim());
  const found = useApi(
    api.journalEntries.partners,
    { query: { q } },
    { enabled: q !== '', keepPrevious: true },
  );
  return (
    <Dialog
      wide
      title={t('entry.partnerNeeded')}
      onClose={onClose}
      footer={<Button onClick={onClose}>{t('action.cancel')}</Button>}
    >
      {found.error && <ErrorNotice error={found.error} />}
      {/* Room for the list, which a dialog would cut off. */}
      <div className="min-h-[300px]">
        <div className="border-b-2 border-carbon [&>div>div]:max-w-full">
          <Lookup
            autoFocus
            label={t('entry.partnerSearch')}
            placeholder={t('entry.partnerSearch')}
            typed={typed}
            onType={setTyped}
            items={q === '' ? undefined : found.data?.items}
            loading={found.isFetching || q !== typed.trim()}
            itemKey={(partner) => partner.id}
            columns={[
              {
                key: 'code',
                header: t('chart.code'),
                width: '100px',
                cell: (partner) => <Figure>{partner.code}</Figure>,
              },
              {
                key: 'name',
                header: t('col.partner'),
                width: 'minmax(0,1fr)',
                cell: (partner, query) => (
                  <bdi>
                    <Highlight text={partner.name} query={query} />
                  </bdi>
                ),
              },
            ]}
            onChoose={onChoose}
            empty={t('entry.partnerNone')}
          />
        </div>
      </div>
    </Dialog>
  );
}
