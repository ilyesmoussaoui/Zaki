import {
  Amount,
  AmountField,
  Button,
  CheckField,
  Chip,
  DataTable,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  GoLink,
  LoadingLine,
  Segmented,
  SelectField,
  TextField,
  useServerFieldErrors,
  useShortcuts,
  useToast,
  type Column,
} from '@zaki/ui';
import { api, type api as Api, type ResponseOf } from '@zaki/contracts';
import { algiersDate, parseDecimalInput } from '@zaki/i18n';
import { useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { useAction, useApi, useApiPages } from '../api.js';
import { isNegative, isPositive, isZero, sum } from '../decimal.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { changesOf } from '../shared/form.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { periodOf, PeriodSelect, type Period } from '../shared/period.js';
import { useSureAction } from '../shared/sure.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import { CASHBOXES, CLOSINGS, MONEY, PAYMENTS } from './paths.js';

type Account = Api.TreasuryAccount;
const CASH_KINDS: readonly Account['kind'][] = ['CASHBOX', 'VAN_CASHBOX'];
export const isCashbox = (account: Pick<Account, 'kind'>) => CASH_KINDS.includes(account.kind);

export function Accounts() {
  const [, params] = useRoute(`${CASHBOXES}/:id`);
  return params ? <AccountPage key={params.id} id={params.id} /> : <AccountList />;
}

/** A cashbox left open over night stops its next day. */
function ClosingState({ account }: { account: Account }) {
  const t = useT();
  if (account.kind !== 'CASHBOX') return null;
  if (account.overdueClosing) {
    return (
      <Chip tone="bad">
        {t('account.toClose')} <DateText value={account.overdueClosing} />
      </Chip>
    );
  }
  return (
    account.lastClosedOn && (
      <span className="text-ink2">
        {t('account.closed')} <DateText value={account.lastClosedOn} />
      </span>
    )
  );
}

function AccountList() {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [archived, setArchived] = useState(false);
  const [open, setOpen] = useState<'new' | 'transfer' | null>(null);
  const accounts = useApi(api.treasuryAccounts.list, {
    query: archived ? { archived: 'true' as const } : {},
  });
  const rows = accounts.data?.items;
  const mayCreate = can(api.treasuryAccounts.create);
  const isFirst = rows?.length === 0 && mayCreate;
  const mayTransfer =
    can(api.treasuryTransfers.create) &&
    (rows?.filter(({ kind }) => kind !== 'CHECK_PORTFOLIO').length ?? 0) > 1;
  useShortcuts(
    mayCreate && !isFirst
      ? [
          {
            combo: 'F3',
            label: t('account.new'),
            run: () => {
              setOpen('new');
            },
          },
        ]
      : [],
  );
  const columns: Column<Account>[] = [
    {
      key: 'name',
      header: t('account.name'),
      share: 2.4,
      cell: (row) => <bdi>{name(row.name, row.nameAr)}</bdi>,
    },
    {
      key: 'kind',
      header: t('account.kind'),
      share: 1.3,
      cell: (row) => <span className="text-ink2">{t(`account.kind.${row.kind}`)}</span>,
    },
    {
      key: 'bank',
      header: t('account.rib'),
      share: 2.2,
      cell: (row) => row.rib && <Figure className="text-ink2">{row.rib}</Figure>,
    },
    {
      key: 'closing',
      header: t('account.closing'),
      share: 1.8,
      cell: (row) => <ClosingState account={row} />,
    },
    {
      key: 'balance',
      header: t('account.balance'),
      share: 1.5,
      figure: true,
      cell: (row) => (
        <Amount
          value={row.balance}
          className={`font-semibold ${isNegative(row.balance) ? 'text-stamp' : ''}`}
        />
      ),
    },
  ];
  const total = (label: string, chosen: readonly Account[]) => (
    <div className="border-s border-rule px-5 py-2 first:border-s-0">
      <dt className="text-[13px] font-medium">{label}</dt>
      <dd className="figure text-[21px] leading-tight font-semibold rtl:text-right">
        <Amount value={sum(chosen.map(({ balance }) => balance))} />
      </dd>
    </div>
  );
  return (
    <LedgerPage
      title={t('account.title')}
      filters={
        <CheckField label={t('account.showArchived')} checked={archived} onChange={setArchived} />
      }
    >
      {accounts.error && (
        <ErrorNotice error={accounts.error} onRetry={() => void accounts.refetch()} />
      )}
      {rows && rows.length > 1 && (
        <dl className="mb-4 grid grid-cols-3 border-y border-ink">
          {total(t('account.inCash'), rows.filter(isCashbox))}
          {total(
            t('account.inBank'),
            rows.filter(({ kind }) => kind === 'BANK' || kind === 'CCP'),
          )}
          {rows.some(({ kind }) => kind === 'CHECK_PORTFOLIO') &&
            total(
              t('account.inChecks'),
              rows.filter(({ kind }) => kind === 'CHECK_PORTFOLIO'),
            )}
        </dl>
      )}
      <DataTable
        label={t('account.title')}
        minWidth={900}
        columns={columns}
        rows={rows}
        loading={accounts.isFetching}
        rowKey={(row) => row.id}
        rowHref={(row) => `${CASHBOXES}/${row.id}`}
        empty={<EmptyState title={t('account.none')}>{t('account.noneHint')}</EmptyState>}
      />
      {mayCreate && !isFirst && (
        <Button
          className="mt-4"
          onClick={() => {
            setOpen('new');
          }}
        >
          {t('account.new')}
        </Button>
      )}
      {isFirst && (
        <PrimaryAction
          combo="F3"
          onRun={() => {
            setOpen('new');
          }}
        >
          {t('account.new')}
        </PrimaryAction>
      )}
      {mayTransfer && (
        <PrimaryAction
          onRun={() => {
            setOpen('transfer');
          }}
        >
          {t('transfer.title')}
        </PrimaryAction>
      )}
      {open === 'new' && (
        <AccountDialog
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
      {open === 'transfer' && (
        <TransferDialog
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
    </LedgerPage>
  );
}

type Movement = ResponseOf<typeof api.treasuryMovements.list>['items'][number];

function AccountPage({ id }: { id: string }) {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [period, setPeriod] = useState<Period>('month');
  const [direction, setDirection] = useState<'ALL' | 'IN' | 'OUT'>('ALL');
  const [open, setOpen] = useState<'edit' | 'transfer' | 'archive' | null>(null);
  const account = useApi(api.treasuryAccounts.get, { params: { id } });
  const movements = useApiPages(api.treasuryMovements.list, {
    query: {
      accountId: id,
      ...periodOf(period, algiersDate(new Date())),
      ...(direction === 'ALL' ? {} : { direction }),
    },
  });
  const archive = useAction(api.treasuryAccounts.archive, {
    refresh: [api.treasuryAccounts.list, api.treasuryAccounts.get],
    onDone: () => {
      navigate(CASHBOXES);
    },
  });
  const it = account.data;
  const manages = can(api.treasuryAccounts.update) && it && it.kind !== 'CHECK_PORTFOLIO';
  useShortcuts([
    ...(manages
      ? [
          {
            combo: 'F4',
            label: t('action.edit'),
            run: () => {
              setOpen('edit');
            },
          },
        ]
      : []),
    {
      combo: 'Escape',
      label: t('action.close'),
      run: () => {
        navigate(CASHBOXES);
      },
    },
  ]);
  if (account.error) return <ErrorNotice error={account.error} />;
  if (!it) return <LoadingLine active />;
  const columns: Column<Movement>[] = [
    {
      key: 'date',
      header: t('column.date'),
      share: 1,
      cell: (row) => <DateText value={row.date} />,
    },
    {
      key: 'kind',
      header: t('movement.kind'),
      share: 1.6,
      cell: (row) =>
        row.paymentId ? (
          <GoLink href={`${PAYMENTS}/${row.paymentId}`}>{t(`movement.${row.kind}`)}</GoLink>
        ) : (
          t(`movement.${row.kind}`)
        ),
    },
    {
      key: 'label',
      header: t('movement.label'),
      share: 2.6,
      cell: (row) => <bdi>{row.label}</bdi>,
    },
    {
      key: 'reference',
      header: t('column.reference'),
      share: 1.2,
      cell: (row) => row.reference && <Figure className="text-ink2">{row.reference}</Figure>,
    },
    {
      key: 'in',
      header: t('movement.in'),
      share: 1.2,
      figure: true,
      cell: (row) => row.direction === 'IN' && <Amount value={row.amount} />,
    },
    {
      key: 'out',
      header: t('movement.out'),
      share: 1.2,
      figure: true,
      cell: (row) => row.direction === 'OUT' && <Amount value={row.amount} />,
    },
    {
      key: 'after',
      header: t('movement.after'),
      share: 1.3,
      figure: true,
      cell: (row) => <Amount value={row.balanceAfter} className="text-ink2" />,
    },
  ];
  return (
    <LedgerPage
      title={<bdi>{name(it.name, it.nameAr)}</bdi>}
      hint={
        <>
          {t(`account.kind.${it.kind}`)}
          {it.agency && (
            <>
              , <bdi>{it.agency}</bdi>
            </>
          )}
          {it.rib && (
            <>
              . {t('account.rib')} <Figure>{it.rib}</Figure>
            </>
          )}
        </>
      }
      action={
        <div className="text-end">
          <p className="text-[13px] text-ink2">{t('account.balance')}</p>
          <p className="figure text-[28px] leading-tight font-semibold">
            <Amount value={it.balance} unit />
          </p>
          <ClosingState account={it} />
        </div>
      }
      filters={
        <>
          <Segmented
            label={t('movement.direction')}
            value={direction}
            options={(['ALL', 'IN', 'OUT'] as const).map((value) => ({
              value,
              label: t(`movement.${value}`),
            }))}
            onChange={setDirection}
          />
          <PeriodSelect value={period} onChange={setPeriod} />
          <span className="flex-1" />
          {manages && (
            <Button
              variant="quiet"
              onClick={() => {
                setOpen('edit');
              }}
            >
              {t('action.edit')}
            </Button>
          )}
          {manages && can(api.treasuryAccounts.archive) && !it.archived && isZero(it.balance) && (
            <Button
              variant="quiet"
              onClick={() => {
                setOpen('archive');
              }}
            >
              {t('account.archive')}
            </Button>
          )}
        </>
      }
    >
      <PagedTable
        pages={movements}
        minWidth={980}
        label={t('movement.title')}
        columns={columns}
        rowKey={(row) => row.id}
        empty={<EmptyState title={t('movement.none')}>{t('movement.noneHint')}</EmptyState>}
      />
      {it.kind === 'CASHBOX' && can(api.dailyClosings.close) ? (
        <PrimaryAction
          onRun={() => {
            navigate(`${CLOSINGS}/new?account=${id}`);
          }}
        >
          {t('closing.count')}
        </PrimaryAction>
      ) : (
        can(api.treasuryTransfers.create) &&
        it.kind !== 'CHECK_PORTFOLIO' && (
          <PrimaryAction
            onRun={() => {
              setOpen('transfer');
            }}
          >
            {t('transfer.title')}
          </PrimaryAction>
        )
      )}
      {open === 'edit' && (
        <AccountDialog
          account={it}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
      {open === 'transfer' && (
        <TransferDialog
          from={id}
          onClose={() => {
            setOpen(null);
          }}
        />
      )}
      {open === 'archive' && (
        <ConfirmDialog
          title={t('account.archive')}
          confirm={t('account.archive')}
          error={archive.error}
          busy={archive.isPending}
          onConfirm={() => {
            archive.mutate({ params: { id }, body: { version: it.version } });
          }}
          onClose={() => {
            setOpen(null);
          }}
        >
          {t('account.archiveHint')}
        </ConfirmDialog>
      )}
    </LedgerPage>
  );
}

const KINDS = ['CASHBOX', 'BANK', 'CCP'] as const;
const orNull = (typed: string) => typed.trim() || null;

/** A new cashbox or bank account, or the details of one. Its balance only moves by movements. */
function AccountDialog({ account, onClose }: { account?: Account; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const [kind, setKind] = useState<(typeof KINDS)[number]>(
    KINDS.find((item) => item === account?.kind) ?? 'CASHBOX',
  );
  const [typed, setTyped] = useState({
    code: account?.code ?? '',
    name: account?.name ?? '',
    nameAr: account?.nameAr ?? '',
    bankName: account?.bankName ?? '',
    agency: account?.agency ?? '',
    rib: account?.rib ?? '',
    opening: '',
  });
  const [overdraft, setOverdraft] = useState(account?.allowNegative ?? false);
  const [tried, setTried] = useState(false);
  const done = {
    refresh: [api.treasuryAccounts.list, api.treasuryAccounts.get],
    onDone: () => {
      toast(t('account.saved'));
      onClose();
    },
  };
  const create = useSureAction(api.treasuryAccounts.create, done);
  const update = useAction(api.treasuryAccounts.update, done);
  const error = create.error ?? update.error;
  const refused = useServerFieldErrors(error);
  const bank = kind !== 'CASHBOX';
  const opening = typed.opening.trim() === '' ? null : parseDecimalInput(typed.opening);
  const wrong = {
    code: !account && !/^[A-Z0-9][A-Z0-9_-]{0,19}$/.test(typed.code),
    name: typed.name.trim().length < 2,
    rib: bank && typed.rib !== '' && !/^\d{20}$/.test(typed.rib),
    opening: typed.opening.trim() !== '' && opening === null,
  };
  const field = (key: keyof typeof typed) => ({
    value: typed[key],
    onChange: (event: { target: { value: string } }) => {
      setTyped({ ...typed, [key]: event.target.value });
    },
  });
  const details = {
    name: typed.name.trim(),
    nameAr: orNull(typed.nameAr),
    ...(bank
      ? {
          bankName: orNull(typed.bankName),
          agency: orNull(typed.agency),
          rib: orNull(typed.rib),
          allowNegative: overdraft,
        }
      : {}),
  };
  return (
    <Dialog
      title={t(account ? 'account.edit' : 'account.new')}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (Object.values(wrong).some(Boolean)) return;
        if (account) {
          const before: Partial<typeof details> = {
            name: account.name,
            nameAr: account.nameAr,
            bankName: account.bankName,
            agency: account.agency,
            rib: account.rib,
            allowNegative: account.allowNegative,
          };
          update.mutate({
            params: { id: account.id },
            body: { ...changesOf(before, details), version: account.version },
          });
        } else {
          create.mutate({
            body: {
              ...details,
              code: typed.code,
              kind,
              ...(opening && !isZero(opening) ? { openingBalance: opening } : {}),
            },
          });
        }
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
      {error && <ErrorNotice error={error} />}
      {!account && (
        <Segmented
          label={t('account.kind')}
          value={kind}
          options={KINDS.map((value) => ({ value, label: t(`account.kind.${value}`) }))}
          onChange={setKind}
        />
      )}
      <div className="grid grid-cols-2 gap-x-4 gap-y-3">
        <TextField
          label={t('account.name')}
          autoFocus
          maxLength={160}
          error={refused.name ?? (tried && wrong.name ? t('field.required') : undefined)}
          {...field('name')}
        />
        <TextField
          label={t('account.nameAr')}
          optional
          dir="rtl"
          maxLength={160}
          {...field('nameAr')}
        />
        {!account && (
          <TextField
            label={t('account.code')}
            code
            maxLength={20}
            hint={t('account.codeHint')}
            error={refused.code ?? (tried && wrong.code ? t('field.invalid') : undefined)}
            value={typed.code}
            onChange={(event) => {
              setTyped({ ...typed, code: event.target.value.toUpperCase() });
            }}
          />
        )}
        {!account && (
          <AmountField
            label={t('account.opening')}
            optional
            hint={t('account.openingHint')}
            error={
              refused.openingBalance ?? (tried && wrong.opening ? t('field.invalid') : undefined)
            }
            value={typed.opening}
            onChange={(value) => {
              setTyped({ ...typed, opening: value });
            }}
          />
        )}
        {bank && (
          <>
            <TextField label={t('account.bank')} optional maxLength={120} {...field('bankName')} />
            <TextField label={t('account.agency')} optional maxLength={120} {...field('agency')} />
            <TextField
              className="col-span-2"
              label={t('account.rib')}
              optional
              code
              inputMode="numeric"
              maxLength={20}
              hint={t('account.ribHint')}
              error={refused.rib ?? (tried && wrong.rib ? t('account.ribWrong') : undefined)}
              {...field('rib')}
            />
          </>
        )}
      </div>
      {bank && (
        <CheckField
          label={t('account.overdraft')}
          hint={t('account.overdraftHint')}
          checked={overdraft}
          onChange={setOverdraft}
        />
      )}
    </Dialog>
  );
}

/** Cash taken to the bank, or change given to another cashbox. */
function TransferDialog({ from, onClose }: { from?: string; onClose: () => void }) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const accounts = useApi(api.treasuryAccounts.list, { query: {} });
  const places =
    accounts.data?.items.filter((item) => !item.archived && item.kind !== 'CHECK_PORTFOLIO') ?? [];
  const [chosen, setChosen] = useState({ from: from ?? '', to: '' });
  const [typed, setTyped] = useState('');
  const [reference, setReference] = useState('');
  const [tried, setTried] = useState(false);
  const source = places.find(({ id }) => id === chosen.from) ?? places[0];
  const targets = places.filter(({ id }) => id !== source?.id);
  const target =
    targets.find(({ id }) => id === chosen.to) ??
    targets.find(({ kind }) => (source && isCashbox(source) ? kind === 'BANK' : true)) ??
    targets[0];
  const amount = parseDecimalInput(typed);
  const valid = amount !== null && isPositive(amount);
  const move = useSureAction(api.treasuryTransfers.create, {
    refresh: MONEY,
    onDone: () => {
      toast(t('transfer.done'));
      onClose();
    },
  });
  const refused = useServerFieldErrors(move.error);
  const options = (items: readonly Account[]) =>
    items.map((item) => ({ value: item.id, label: name(item.name, item.nameAr) }));
  return (
    <Dialog
      title={t('transfer.title')}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (!valid || !source || !target) return;
        move.mutate({
          body: {
            fromAccountId: source.id,
            toAccountId: target.id,
            amount,
            ...(reference.trim() ? { reference: reference.trim() } : {}),
          },
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          {source && target && (
            <Button type="submit" variant="primary" busy={move.isPending}>
              {t('transfer.run')}
            </Button>
          )}
        </>
      }
    >
      {move.error && <ErrorNotice error={move.error} />}
      {accounts.data && !target && <p>{t('transfer.onlyOne')}</p>}
      {source && target && (
        <>
          <div className="grid grid-cols-2 gap-4">
            <SelectField
              label={t('transfer.from')}
              value={source.id}
              options={options(places)}
              hint={
                <>
                  {t('account.balance')} <Amount value={source.balance} />
                </>
              }
              onChange={(value) => {
                setChosen({ ...chosen, from: value });
              }}
            />
            <SelectField
              label={t('transfer.to')}
              value={target.id}
              options={options(targets)}
              hint={
                <>
                  {t('account.balance')} <Amount value={target.balance} />
                </>
              }
              onChange={(value) => {
                setChosen({ ...chosen, to: value });
              }}
            />
          </div>
          <div className="grid grid-cols-2 gap-4">
            <AmountField
              label={t('column.amount')}
              autoFocus
              value={typed}
              error={refused.amount ?? (tried && !valid ? t('field.required') : undefined)}
              onChange={setTyped}
            />
            <TextField
              label={t('transfer.slip')}
              optional
              code
              maxLength={120}
              value={reference}
              onChange={(event) => {
                setReference(event.target.value);
              }}
            />
          </div>
        </>
      )}
    </Dialog>
  );
}
