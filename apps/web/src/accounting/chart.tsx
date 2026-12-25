import {
  Button,
  CheckField,
  Chip,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  LoadingLine,
  SearchField,
  Segmented,
  TextField,
  useFormCheck,
  useServerFieldErrors,
  useToast,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { Fragment, useDeferredValue, useMemo, useState } from 'react';
import { useAction, useApi } from '../api.js';
import { fold } from '../messages.js';
import { useSession } from '../session.js';
import { FilterSelect, LedgerPage } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { BookTable } from './book-table.js';
import { useT } from './messages.js';
import { AccountName, AccountPicker } from './parts.js';
import { ledgerHref } from './paths.js';
import { WithBooks } from './range.js';

export function Chart() {
  return <WithBooks>{() => <ChartPage />}</WithBooks>;
}

type View = 'accounts' | 'rules';

function ChartPage() {
  const t = useT();
  const { can } = useSession();
  const [view, setView] = useState<View>('accounts');
  const [open, setOpen] = useState<Api.GlAccount | 'new' | null>(null);
  return (
    <LedgerPage
      title={t('chart.title')}
      action={
        <Segmented<View>
          label={t('chart.view')}
          value={view}
          options={(['accounts', 'rules'] as const).map((value) => ({
            value,
            label: t(`chart.${value}`),
          }))}
          onChange={setView}
        />
      }
    >
      {view === 'accounts' ? <Accounts onEdit={setOpen} /> : <Rules />}
      {view === 'accounts' && can(api.glAccounts.create) && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            setOpen('new');
          }}
        >
          {t('chart.new')}
        </PrimaryAction>
      )}
      {open !== null && (
        <AccountDialog
          {...(open === 'new' ? {} : { account: open })}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
    </LedgerPage>
  );
}

const ALL = '';
const CLASSES = ['1', '2', '3', '4', '5', '6', '7'] as const;

function Accounts({ onEdit }: { onEdit: (account: Api.GlAccount) => void }) {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [typed, setTyped] = useState('');
  const [group, setGroup] = useState<string>(ALL);
  const [onlyUsed, setOnlyUsed] = useState(false);
  const q = useDeferredValue(typed.trim());
  const chart = useApi(api.glAccounts.list, {});
  const rows = useMemo(() => {
    const words = fold(q).split(/\s+/).filter(Boolean);
    return chart.data?.items.filter((account) => {
      if (!account.code.startsWith(group) || (onlyUsed && !account.used)) return false;
      const text = fold(`${account.nameFr} ${account.nameAr ?? ''}`);
      return words.every((word) => account.code.startsWith(word) || text.includes(word));
    });
  }, [chart.data, q, group, onlyUsed]);
  const mayEdit = can(api.glAccounts.update);
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
        <SearchField label={t('account.search')} value={typed} onChange={setTyped} />
        <FilterSelect
          label={t('chart.class')}
          value={group}
          options={[
            { value: ALL, label: t('chart.allClasses') },
            ...CLASSES.map((value) => ({ value, label: t(`chart.class.${value}`) })),
          ]}
          onChange={setGroup}
        />
        <CheckField label={t('chart.used')} checked={onlyUsed} onChange={setOnlyUsed} />
      </div>
      {chart.error ? (
        <ErrorNotice error={chart.error} onRetry={() => void chart.refetch()} />
      ) : rows?.length === 0 ? (
        <EmptyState title={t('chart.none')}>{t('account.none')}</EmptyState>
      ) : (
        <BookTable
          label={t('chart.accounts')}
          rows={rows ?? []}
          rowKey={(row) => row.id}
          rowHref={(row) => (row.used ? ledgerHref(row.code) : undefined)}
          rowLevel={(row) => (row.isPostable ? 'line' : 'total')}
          loading={chart.isFetching}
          minWidth={760}
          columns={[
            {
              key: 'code',
              header: t('col.account'),
              share: 1.1,
              cell: (row) => (
                <span style={{ paddingInlineStart: Math.max(0, row.code.length - 2) * 10 }}>
                  <Figure className="font-semibold">{row.code}</Figure>
                </span>
              ),
            },
            {
              key: 'name',
              header: t('col.name'),
              share: 5,
              cell: (row) => <bdi>{name(row.nameFr, row.nameAr)}</bdi>,
            },
            {
              key: 'kind',
              header: t('chart.traits'),
              share: 2.2,
              cell: (row) => (
                <span className="flex gap-1.5 font-normal">
                  {row.archived && <Chip tone="warn">{t('chart.archived')}</Chip>}
                  {row.treasuryAccountId && <Chip>{t('chart.treasury')}</Chip>}
                  {row.needsPartner && row.isPostable && <Chip>{t('col.partner')}</Chip>}
                  {row.isReconcilable && row.isPostable && <Chip>{t('chart.reconcilable')}</Chip>}
                </span>
              ),
            },
            {
              key: 'edit',
              header: <span className="sr-only">{t('action.edit')}</span>,
              share: 0.9,
              cell: (row) =>
                mayEdit && (
                  <span className="relative z-1 flex justify-end">
                    <Button
                      variant="quiet"
                      className="h-8! text-body"
                      onClick={() => {
                        onEdit(row);
                      }}
                    >
                      {t('action.edit')}
                    </Button>
                  </span>
                ),
            },
          ]}
        />
      )}
    </>
  );
}

function AccountDialog({ account, onClose }: { account?: Api.GlAccount; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [code, setCode] = useState(account?.code ?? '');
  const [nameFr, setNameFr] = useState(account?.nameFr ?? '');
  const [nameAr, setNameAr] = useState(account?.nameAr ?? '');
  const [isReconcilable, setReconcilable] = useState(account?.isReconcilable ?? false);
  const [archived, setArchived] = useState(account?.archived ?? false);
  const body = {
    code: code.trim(),
    nameFr: nameFr.trim(),
    nameAr: nameAr.trim() || null,
    isReconcilable,
  };
  const form = useFormCheck(api.glAccounts.create.body, body);
  const done = {
    refresh: [api.glAccounts.list],
    onDone: () => {
      toast(t('chart.saved'));
      onClose();
    },
  };
  const create = useAction(api.glAccounts.create, done);
  const update = useAction(api.glAccounts.update, done);
  const failure = create.error ?? update.error;
  const errors = { ...useServerFieldErrors(failure), ...form.errors };
  return (
    <Dialog
      title={account ? t('chart.edit', { code: account.code }) : t('chart.new')}
      onClose={onClose}
      onSubmit={() => {
        const checked = form.check();
        if (!checked) return;
        if (!account) {
          create.mutate({ body: checked });
          return;
        }
        update.mutate({
          params: { id: account.id },
          body: {
            version: account.version,
            nameFr: body.nameFr,
            nameAr: body.nameAr,
            isReconcilable,
            ...(archived === account.archived ? {} : { archived }),
          },
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={create.isPending || update.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {failure && <ErrorNotice error={failure} />}
      {!account && (
        <TextField
          className="max-w-[260px]"
          label={t('chart.code')}
          hint={t('chart.codeHint')}
          code
          inputMode="numeric"
          autoFocus
          autoComplete="off"
          value={code}
          error={errors.code}
          onChange={(event) => {
            setCode(event.target.value.replace(/\D/g, ''));
          }}
        />
      )}
      <TextField
        label={t('chart.nameFr')}
        autoFocus={account !== undefined}
        autoComplete="off"
        value={nameFr}
        error={errors.nameFr}
        onChange={(event) => {
          setNameFr(event.target.value);
        }}
      />
      <TextField
        label={t('chart.nameAr')}
        optional
        dir="rtl"
        lang="ar"
        autoComplete="off"
        value={nameAr}
        error={errors.nameAr}
        onChange={(event) => {
          setNameAr(event.target.value);
        }}
      />
      {(!account || account.isPostable) && (
        <CheckField
          label={t('chart.reconcilable')}
          hint={t('chart.reconcilableHint')}
          checked={isReconcilable}
          onChange={setReconcilable}
        />
      )}
      {account?.isPostable && (
        <CheckField
          label={t('chart.archive')}
          hint={t('chart.archiveHint')}
          checked={archived}
          onChange={setArchived}
        />
      )}
    </Dialog>
  );
}

const SOURCES = [
  'SALES_DOCUMENT',
  'PURCHASE_DOCUMENT',
  'STOCK_OPERATION',
  'TREASURY_TRANSACTION',
  'PAYROLL_RUN',
  'TAX_FILING',
] as const;

function useRuleName() {
  const t = useT();
  return (rule: Api.PostingRule): string => {
    const key = `rule.${rule.source}.${rule.eventKey}`;
    return t.has(key) ? t(key) : rule.eventKey;
  };
}

/** Which accounts each operation moves. */
function Rules() {
  const t = useT();
  const { can } = useSession();
  const nameOf = useRuleName();
  const rules = useApi(api.postingRules.list, {});
  const [open, setOpen] = useState<Api.PostingRule | null>(null);
  const mayEdit = can(api.postingRules.update);
  if (rules.error) return <ErrorNotice error={rules.error} onRetry={() => void rules.refetch()} />;
  if (!rules.data) return <LoadingLine active />;
  const side = (rule: Api.PostingRule, which: 'debit' | 'credit') => (
    <>
      <AccountName account={rule[which]} />
      {rule.variableSide?.toLowerCase() === which && (
        <span className="block text-label text-ink2">{t('rules.variable')}</span>
      )}
    </>
  );
  return (
    <>
      <p className="mb-4 max-w-[70ch] text-ink2">{t('rules.hint')}</p>
      <div className="relative overflow-x-auto">
        <table
          aria-label={t('chart.rules')}
          className="w-full min-w-[860px] table-fixed border-separate border-spacing-0"
        >
          <colgroup>
            <col className="w-[30%]" />
            <col className="w-[72px]" />
            <col />
            <col />
            <col className="w-[92px]" />
          </colgroup>
          <thead>
            <tr className="text-label text-ink2 *:h-[30px] *:border-y *:border-ink *:px-2 *:text-start *:font-medium">
              <th scope="col">{t('rules.event')}</th>
              <th scope="col">{t('col.journal')}</th>
              <th scope="col">{t('side.debit')}</th>
              <th scope="col">{t('side.credit')}</th>
              <th scope="col">
                <span className="sr-only">{t('rules.edit')}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {SOURCES.map((source) => (
              <Fragment key={source}>
                <tr>
                  <th
                    scope="colgroup"
                    colSpan={5}
                    className="h-9 border-b border-rule2 bg-well px-2 text-start font-semibold"
                  >
                    {t(`source.${source}`)}
                  </th>
                </tr>
                {rules.data.items
                  .filter((rule) => rule.source === source)
                  .map((rule) => (
                    <tr
                      key={rule.id}
                      className="*:h-11 *:border-b *:border-rule2 *:px-2 *:py-1 hover:bg-well"
                    >
                      <td>{nameOf(rule)}</td>
                      <td>
                        <Figure>{rule.journalCode}</Figure>
                      </td>
                      <td>{side(rule, 'debit')}</td>
                      <td>{side(rule, 'credit')}</td>
                      <td>
                        {mayEdit && (
                          <Button
                            variant="quiet"
                            className="h-8! text-body"
                            onClick={() => {
                              setOpen(rule);
                            }}
                          >
                            {t('rules.edit')}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      {open && (
        <RuleDialog
          rule={open}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
    </>
  );
}

function RuleDialog({ rule, onClose }: { rule: Api.PostingRule; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const nameOf = useRuleName();
  const [debit, setDebit] = useState<Api.AccountRef>(rule.debit);
  const [credit, setCredit] = useState<Api.AccountRef>(rule.credit);
  const update = useAction(api.postingRules.update, {
    refresh: [api.postingRules.list],
    onDone: () => {
      toast(t('rules.saved'));
      onClose();
    },
  });
  const side = (
    which: 'debit' | 'credit',
    account: Api.AccountRef,
    choose: (account: Api.AccountRef) => void,
  ) => (
    <div>
      <p className="text-label text-ink2">{t(`side.${which}`)}</p>
      <p className="mt-0.5">
        <AccountName account={account} />
        {rule.variableSide?.toLowerCase() === which && (
          <span className="block text-label text-ink2">{t('rules.variable')}</span>
        )}
      </p>
      <div className="mt-1 border-b border-ink3 focus-within:border-carbon [&>div>div]:max-w-full">
        <AccountPicker label={`${t('rules.replace')} (${t(`side.${which}`)})`} onChoose={choose} />
      </div>
    </div>
  );
  return (
    <Dialog
      wide
      title={nameOf(rule)}
      onClose={onClose}
      onSubmit={() => {
        update.mutate({
          params: { id: rule.id },
          body: {
            version: rule.version,
            ...(debit.id === rule.debit.id ? {} : { debitAccountId: debit.id }),
            ...(credit.id === rule.credit.id ? {} : { creditAccountId: credit.id }),
          },
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button
            type="submit"
            variant="primary"
            busy={update.isPending}
            disabled={debit.id === rule.debit.id && credit.id === rule.credit.id}
          >
            {t('action.save')}
          </Button>
        </>
      }
    >
      {update.error && <ErrorNotice error={update.error} />}
      {/* Room for the search list, which a dialog would cut off. */}
      <div className="grid min-h-[360px] content-start gap-x-8 gap-y-5 min-[700px]:grid-cols-2">
        {side('debit', debit, setDebit)}
        {side('credit', credit, setCredit)}
      </div>
    </Dialog>
  );
}
