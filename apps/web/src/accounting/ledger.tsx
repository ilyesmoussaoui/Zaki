import {
  Box,
  Button,
  cx,
  DateText,
  EmptyState,
  ErrorNotice,
  Figure,
  GoLink,
  Kbd,
  Line,
  LoadingLine,
  NetPanel,
  useShortcuts,
  Workspace,
} from '@zaki/ui';
import { api, type api as Api, type ResponseOf } from '@zaki/contracts';
import { formatAmount } from '@zaki/i18n';
import { useInfiniteQuery } from '@tanstack/react-query';
import { keyOf } from '@zaki/ui/data';
import { useRef, useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { call, useApi } from '../api.js';
import { isNegative, isZero, subtract } from '../decimal.js';
import { useNames } from '../shared/names.js';
import { LedgerPage } from '../shared/ledger.js';
import { BookTable } from './book-table.js';
import { useT } from './messages.js';
import { AccountPicker, anyAccount, Balance, Clip, ExportButton, Money } from './parts.js';
import { entryHref, LEDGER, ledgerHref, LETTERING } from './paths.js';
import { RangePicker, useRange, WithBooks, type Books } from './range.js';

export function Ledger() {
  const [, params] = useRoute(`${LEDGER}/:code`);
  return (
    <WithBooks>
      {(books) =>
        params ? (
          <AccountPage key={params.code} code={params.code} books={books} />
        ) : (
          <AccountIndex books={books} />
        )
      }
    </WithBooks>
  );
}

/** `F2` brings the cursor to it from anywhere on the page. */
function JumpToAccount() {
  const t = useT();
  const [, navigate] = useLocation();
  const input = useRef<HTMLInputElement>(null);
  useShortcuts([{ combo: 'F2', label: t('col.account'), run: () => input.current?.focus() }]);
  return (
    <div className="flex w-full max-w-[440px] items-center gap-2 border-b-2 border-carbon">
      <Kbd combo="F2" />
      <AccountPicker
        label={t('account.search')}
        keep={anyAccount}
        inputRef={input}
        onChoose={(account) => {
          navigate(ledgerHref(account.code));
        }}
      />
    </div>
  );
}

/** Every account that moved, as the first pages of a bound ledger. */
function AccountIndex({ books }: { books: Books }) {
  const t = useT();
  const name = useNames();
  const [range, setRange] = useRange(books);
  const balance = useApi(
    api.trialBalance.get,
    { query: { ...range, level: 'all' } },
    { keepPrevious: true },
  );
  const rows = balance.data?.rows.filter((row) => !row.isTotal);
  return (
    <LedgerPage
      title={t('ledger.title')}
      hint={t('ledger.hint')}
      action={
        <div className="flex flex-wrap items-center gap-3">
          <RangePicker books={books} range={range} onChange={setRange} />
          <ExportButton kind="ledger" range={range} />
        </div>
      }
      filters={<JumpToAccount />}
    >
      {balance.error ? (
        <ErrorNotice error={balance.error} onRetry={() => void balance.refetch()} />
      ) : rows?.length === 0 ? (
        <EmptyState title={t('ledger.none')}>{t('ledger.noneHint')}</EmptyState>
      ) : (
        <BookTable
          label={t('ledger.title')}
          rows={rows ?? []}
          rowKey={(row) => row.code}
          rowHref={(row) => ledgerHref(row.code)}
          loading={balance.isFetching}
          minWidth={760}
          columns={[
            {
              key: 'code',
              header: t('col.account'),
              share: 0.9,
              cell: (row) => <Figure className="font-semibold">{row.code}</Figure>,
            },
            {
              key: 'name',
              header: t('col.name'),
              share: 4,
              cell: (row) => <bdi>{name(row.nameFr, row.nameAr)}</bdi>,
            },
            {
              key: 'debit',
              header: t('side.debit'),
              figure: true,
              share: 1.4,
              cell: (row) => <Money value={row.debit} />,
            },
            {
              key: 'credit',
              header: t('side.credit'),
              figure: true,
              share: 1.4,
              cell: (row) => <Money value={row.credit} />,
            },
            {
              key: 'balance',
              header: t('ledger.closing'),
              figure: true,
              opens: true,
              share: 1.6,
              cell: (row) => (
                <Balance
                  value={subtract(row.closingDebit, row.closingCredit)}
                  className="font-semibold"
                />
              ),
            },
          ]}
        />
      )}
    </LedgerPage>
  );
}

type LedgerPageData = ResponseOf<typeof api.accountLedger.get>;

function AccountPage({ code, books }: { code: string; books: Books }) {
  const t = useT();
  const name = useNames();
  const [, navigate] = useLocation();
  const [range, setRange] = useRange(books);
  const [partner, setPartner] = useState<{ id: string; name: string } | null>(null);
  const query = { ...range, code, ...(partner ? { partnerId: partner.id } : {}) };
  const pages = useInfiniteQuery({
    queryKey: [...keyOf(api.accountLedger.get, { query }), 'pages'],
    queryFn: ({ pageParam, signal }): Promise<LedgerPageData> =>
      call(
        api.accountLedger.get,
        { query: { ...query, limit: 100, ...(pageParam ? { cursor: pageParam } : {}) } },
        { signal },
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    placeholderData: (previous) => previous,
  });
  const chart = useApi(api.glAccounts.list, {});
  const account = chart.data?.items.find((item) => item.code === code);
  const byPartner = /^4[01]/.test(code);
  const partners = useApi(
    api.trialBalance.partners,
    { query: { ...range, code } },
    { enabled: byPartner, keepPrevious: true },
  );
  useShortcuts([
    {
      combo: 'Escape',
      label: t('action.close'),
      run: () => {
        navigate(LEDGER);
      },
    },
  ]);
  const first = pages.data?.pages[0];
  const lines = pages.data?.pages.flatMap(({ items }) => items) ?? [];
  const hasPartner = lines.some((line) => line.partner !== null);
  return (
    <Workspace
      aside={
        <>
          {first && (
            <Box title={t('ledger.period')}>
              <Line label={t('ledger.opening')}>
                <Balance value={first.opening} />
              </Line>
              <Line label={t('side.debit')}>{formatAmount(first.debit)}</Line>
              <Line label={t('side.credit')}>{formatAmount(first.credit)}</Line>
              {account?.isReconcilable && (
                <p className="mt-3">
                  <GoLink href={`${LETTERING}?account=${account.id}`}>{t('ledger.match')}</GoLink>
                </p>
              )}
            </Box>
          )}
          {byPartner && partners.data && partners.data.rows.length > 0 && (
            <Box
              title={t('ledger.partners')}
              action={
                partner && (
                  <button
                    type="button"
                    className="font-medium text-carbon underline underline-offset-3"
                    onClick={() => {
                      setPartner(null);
                    }}
                  >
                    {t('ledger.allPartners')}
                  </button>
                )
              }
            >
              <ul className="-mx-2 max-h-[360px] overflow-y-auto border-t border-rule2">
                {partners.data.rows.map((row) => (
                  <li key={row.partner?.id ?? 'none'} className="border-b border-rule2">
                    <button
                      type="button"
                      disabled={!row.partner}
                      aria-pressed={row.partner?.id === partner?.id && partner !== null}
                      className={cx(
                        'flex w-full items-baseline justify-between gap-3 px-2 py-1.5 text-start -outline-offset-2! enabled:hover:bg-well',
                        partner && row.partner?.id === partner.id && 'bg-carbon-wash',
                      )}
                      onClick={() => {
                        if (row.partner) setPartner({ id: row.partner.id, name: row.partner.name });
                      }}
                    >
                      <Clip>{row.partner?.name ?? t('ledger.noPartner')}</Clip>
                      <Balance value={subtract(row.closingDebit, row.closingCredit)} />
                    </button>
                  </li>
                ))}
              </ul>
            </Box>
          )}
          {first && (
            <NetPanel
              label={t(
                isZero(first.closing)
                  ? 'ledger.zero'
                  : isNegative(first.closing)
                    ? 'ledger.creditBalance'
                    : 'ledger.debitBalance',
              )}
              below={t('dza')}
            >
              {formatAmount(first.closing.replace(/^-/, ''))}
            </NetPanel>
          )}
        </>
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-x-8 gap-y-3 px-6 pt-5 pb-4">
        <div className="min-w-0">
          <h1 className="text-title leading-tight">
            <Figure>{code}</Figure>{' '}
            {first && <bdi>{name(first.account.nameFr, first.account.nameAr)}</bdi>}
          </h1>
          {partner && (
            <p className="mt-1 font-semibold">
              <bdi>{partner.name}</bdi>
            </p>
          )}
        </div>
        <RangePicker books={books} range={range} onChange={setRange} />
      </div>
      <div className="px-6 pb-8">
        <div className="mb-3">
          <JumpToAccount />
        </div>
        {pages.error ? (
          <ErrorNotice error={pages.error} onRetry={() => void pages.refetch()} />
        ) : !first ? (
          <LoadingLine active />
        ) : (
          <BookTable
            label={t('ledger.title')}
            rows={lines}
            rowKey={(line) => line.id}
            rowHref={(line) => entryHref(line.entryId)}
            loading={pages.isFetching}
            minWidth={950}
            before={
              <tr className="font-semibold">
                <td
                  colSpan={hasPartner ? 8 : 7}
                  className="h-[34px] border-b border-rule2 bg-well px-2"
                >
                  <span className="flex items-baseline justify-between gap-4">
                    {t('ledger.opening')}
                    <Balance value={first.opening} className="text-figure" />
                  </span>
                </td>
              </tr>
            }
            columns={[
              {
                key: 'number',
                header: t('col.number'),
                share: 1.95,
                cell: (line) => <Figure>{line.number}</Figure>,
                foot: t('col.total'),
              },
              {
                key: 'date',
                header: t('col.date'),
                share: 1.1,
                cell: (line) => <DateText value={line.date} />,
              },
              ...(hasPartner
                ? [
                    {
                      key: 'partner',
                      header: t('col.partner'),
                      share: 1.7,
                      cell: (line: Api.LedgerLine) =>
                        line.partner && <Clip>{line.partner.name}</Clip>,
                    },
                  ]
                : []),
              {
                key: 'label',
                header: t('col.label'),
                share: 2.1,
                cell: (line) => <Clip>{line.label}</Clip>,
              },
              {
                key: 'letter',
                header: t('col.letter'),
                share: 0.7,
                cell: (line) => line.letter && <Figure>{line.letter}</Figure>,
              },
              {
                key: 'debit',
                header: t('side.debit'),
                figure: true,
                opens: true,
                share: 1.28,
                cell: (line) => <Money value={line.debit} />,
                foot: <Money value={first.debit} />,
              },
              {
                key: 'credit',
                header: t('side.credit'),
                figure: true,
                opens: true,
                share: 1.28,
                cell: (line) => <Money value={line.credit} />,
                foot: <Money value={first.credit} />,
              },
              {
                key: 'balance',
                header: t('col.balance'),
                figure: true,
                opens: true,
                share: 1.85,
                cell: (line) => <Balance value={line.balance} className="font-semibold" />,
                foot: <Balance value={first.closing} />,
              },
            ]}
          />
        )}
        {first && lines.length === 0 && <p className="mt-3 text-ink2">{t('ledger.noneLines')}</p>}
        {pages.hasNextPage && (
          <Button
            className="mt-4"
            busy={pages.isFetchingNextPage}
            onClick={() => void pages.fetchNextPage()}
          >
            {t('action.loadMore')}
          </Button>
        )}
      </div>
    </Workspace>
  );
}
