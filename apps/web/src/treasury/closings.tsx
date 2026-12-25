import {
  Amount,
  Box,
  Chip,
  cx,
  DateText,
  EmptyState,
  ErrorNotice,
  Figure,
  GoLink,
  InstantText,
  Line,
  LoadingLine,
  NetPanel,
  Notice,
  problemOf,
  Rate,
  TextAreaField,
  useShortcuts,
  useToast,
  Workspace,
  type Column,
} from '@zaki/ui';
import { api, type api as Api, type ResponseOf } from '@zaki/contracts';
import { algiersDate, formatAmount } from '@zaki/i18n';
import { useRef, useState, type ReactNode } from 'react';
import { useLocation, useRoute, useSearch } from 'wouter';
import { useApi, useApiPages } from '../api.js';
import {
  compare,
  isNegative,
  isPositive,
  isZero,
  multiply,
  negate,
  subtract,
  sum,
} from '../decimal.js';
import { useSession } from '../session.js';
import { ApprovalDialog, approvableBy } from '../shared/approval.js';
import { ChoiceDialog } from '../shared/choice-dialog.js';
import { FilterSelect, LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { periodOf, PeriodSelect, type Period } from '../shared/period.js';
import { usePlaces } from '../shared/places.js';
import { useSureAction } from '../shared/sure.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { PrintAction } from '../shared/printing.js';
import { useT } from './messages.js';
import { CASHBOXES, CLOSINGS, MONEY } from './paths.js';

export function Closings() {
  const [, params] = useRoute(`${CLOSINGS}/:id`);
  const accountId = new URLSearchParams(useSearch()).get('account');
  if (params?.id === 'new' && accountId) return <CloseDay key={accountId} accountId={accountId} />;
  return params && params.id !== 'new' ? (
    <ClosingPage key={params.id} id={params.id} />
  ) : (
    <ClosingList />
  );
}

type Row = ResponseOf<typeof api.dailyClosings.list>['items'][number];

function ClosingList() {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [accountId, setAccountId] = useState('ALL');
  const [period, setPeriod] = useState<Period>('month');
  const [choosing, setChoosing] = useState(false);
  const { accounts, ready } = usePlaces();
  const boxes = accounts.filter(({ kind }) => kind === 'CASHBOX');
  const late = boxes.filter(({ overdueClosing }) => overdueClosing !== null);
  const closings = useApiPages(api.dailyClosings.list, {
    query: {
      ...periodOf(period, algiersDate(new Date())),
      ...(accountId === 'ALL' ? {} : { accountId }),
    },
  });
  const count = (id: string) => {
    navigate(`${CLOSINGS}/new?account=${id}`);
  };
  const columns: Column<Row>[] = [
    {
      key: 'number',
      header: t('closing.number'),
      share: 1,
      cell: (row) => <Figure>{row.zNumber}</Figure>,
    },
    {
      key: 'date',
      header: t('closing.day'),
      share: 1,
      cell: (row) => <DateText value={row.businessDate} />,
    },
    {
      key: 'account',
      header: t('account.kind.CASHBOX'),
      share: 1.6,
      cell: (row) => <bdi>{row.accountName}</bdi>,
    },
    {
      key: 'by',
      header: t('closing.by'),
      share: 2.2,
      cell: (row) => (
        <>
          <bdi>{row.closedBy}</bdi>, <InstantText value={row.closedAt} />
        </>
      ),
    },
    {
      key: 'expected',
      header: t('closing.expected'),
      share: 1.3,
      figure: true,
      cell: (row) => <Amount value={row.expected} />,
    },
    {
      key: 'counted',
      header: t('closing.counted'),
      share: 1.3,
      figure: true,
      cell: (row) => <Amount value={row.counted} />,
    },
    {
      key: 'difference',
      header: t('closing.difference'),
      share: 1.1,
      figure: true,
      cell: (row) =>
        isZero(row.difference) ? (
          <span className="text-ok">0,00</span>
        ) : (
          <>
            {row.isRounding && (
              <span className="me-2 text-label text-ink2">{t('closing.rounding')}</span>
            )}
            <Amount
              value={row.difference}
              className={row.isRounding ? 'text-ink2' : 'font-semibold text-stamp'}
            />
          </>
        ),
    },
  ];
  return (
    <LedgerPage
      title={t('closing.title')}
      filters={
        <>
          {boxes.length > 1 && (
            <FilterSelect
              label={t('account.kind.CASHBOX')}
              value={accountId}
              options={[
                { value: 'ALL', label: t('closing.allBoxes') },
                ...boxes.map((item) => ({ value: item.id, label: name(item.name, item.nameAr) })),
              ]}
              onChange={setAccountId}
            />
          )}
          <PeriodSelect value={period} onChange={setPeriod} />
        </>
      }
    >
      {late.map((item) => (
        <Notice
          key={item.id}
          tone="warn"
          className="mb-3"
          title={t('closing.late', { name: name(item.name, item.nameAr) })}
          action={
            can(api.dailyClosings.close) && (
              <GoLink href={`${CLOSINGS}/new?account=${item.id}`}>{t('closing.count')}</GoLink>
            )
          }
        >
          {t('closing.lateHint')} {item.overdueClosing && <DateText value={item.overdueClosing} />}
        </Notice>
      ))}
      <PagedTable
        pages={closings}
        minWidth={940}
        label={t('closing.title')}
        columns={columns}
        rowKey={(row) => row.id}
        rowHref={(row) => `${CLOSINGS}/${row.id}`}
        empty={
          <EmptyState title={t('closing.none')}>
            {boxes.length > 0 || !ready ? (
              t('closing.noneHint')
            ) : (
              <>
                {t('account.noneHint')} <GoLink href={CASHBOXES}>{t('account.title')}</GoLink>
              </>
            )}
          </EmptyState>
        }
      />
      {can(api.dailyClosings.close) && boxes[0] && (
        <PrimaryAction
          onRun={() => {
            const [only] = boxes;
            if (boxes.length === 1 && only) count(only.id);
            else setChoosing(true);
          }}
        >
          {t('closing.count')}
        </PrimaryAction>
      )}
      {choosing && (
        <ChoiceDialog
          title={t('closing.which')}
          current={late[0]?.id}
          choices={boxes.map((item) => ({
            key: item.id,
            label: name(item.name, item.nameAr),
            note: item.overdueClosing ? (
              <Chip tone="bad">
                <DateText value={item.overdueClosing} />
              </Chip>
            ) : (
              <Amount value={item.balance} />
            ),
          }))}
          onChoose={count}
          onClose={() => {
            setChoosing(false);
          }}
        />
      )}
    </LedgerPage>
  );
}

type Preview = ResponseOf<typeof api.dailyClosings.preview>;
type Closing = Api.DailyClosing;
type Figures = Omit<Preview, 'denominations' | 'rounding' | 'canClose'>;
type Coin = Preview['denominations'][number];

const HEAD = 'h-[29px] border-y border-ink px-2 text-label font-medium text-ink2';
const CELL = 'h-9 border-b border-rule px-2';

function ColumnTitle({ children }: { children: ReactNode }) {
  return <h2 className="mb-1.5 text-name">{children}</h2>;
}

/** What went through the drawer since the last count, up to what it should hold now. */
function Expected({ figures }: { figures: Figures }) {
  const t = useT();
  const rows = figures.cash.flatMap((move) => {
    const receipts = move.kind === 'CUSTOMER_RECEIPT';
    // The duty taken with the receipts is shown on its own line.
    const inside = receipts ? subtract(move.in, figures.stampDuty.amount) : move.in;
    return [
      {
        key: move.kind,
        label: t(`movement.${move.kind}`),
        count: move.count,
        net: subtract(inside, move.out),
      },
    ];
  });
  return (
    <>
      <table className="w-full border-separate border-spacing-0">
        <thead>
          <tr>
            <th className={cx(HEAD, 'text-start')}>{t('movement.kind')}</th>
            <th className={cx(HEAD, 'figure-cell')}>{t('column.amount')}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className={CELL}>{t('closing.opening')}</td>
            <td className={cx(CELL, 'figure-cell text-figure')}>
              <Amount value={figures.opening} />
            </td>
          </tr>
          {rows.map((row) => (
            <tr key={row.key}>
              <td className={CELL}>
                {row.label}{' '}
                <span className="ms-1 text-[13px] text-ink2">
                  {t('closing.pieces', { count: row.count })}
                </span>
              </td>
              <td className={cx(CELL, 'figure-cell text-figure')}>
                <Amount value={row.net} />
              </td>
            </tr>
          ))}
          {!isZero(figures.stampDuty.amount) && (
            <tr>
              <td className={CELL}>
                {t('pay.stamp')}{' '}
                <span className="ms-1 text-[13px] text-ink2">
                  {t('closing.pieces', { count: figures.stampDuty.count })}
                </span>
              </td>
              <td className={cx(CELL, 'figure-cell text-figure')}>
                <Amount value={figures.stampDuty.amount} />
              </td>
            </tr>
          )}
          <tr className="font-semibold">
            <td className={cx(CELL, 'border-ink')}>{t('closing.expected')}</td>
            <td className={cx(CELL, 'figure-cell border-ink text-figure')}>
              <Amount value={figures.expected} />
            </td>
          </tr>
        </tbody>
      </table>
      {figures.otherMethods.length > 0 && (
        <div className="mt-6">
          <ColumnTitle>{t('closing.otherMethods')}</ColumnTitle>
          <table className="w-full border-separate border-spacing-0">
            <thead>
              <tr>
                <th className={cx(HEAD, 'text-start')}>{t('method.label')}</th>
                <th className={cx(HEAD, 'figure-cell')}>{t('closing.count2')}</th>
                <th className={cx(HEAD, 'figure-cell')}>{t('column.amount')}</th>
              </tr>
            </thead>
            <tbody>
              {figures.otherMethods.map((item) => (
                <tr key={item.mode}>
                  <td className={CELL}>{t(`method.${item.mode}`)}</td>
                  <td className={cx(CELL, 'figure-cell text-figure')}>{item.count}</td>
                  <td className={cx(CELL, 'figure-cell text-figure')}>
                    <Amount value={item.amount} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

/** What the company sold since the last count of this drawer. */
function DaySales({ figures }: { figures: Figures }) {
  const t = useT();
  const { sales, series } = figures;
  return (
    <Box title={t('closing.sales')}>
      <Line label={t('closing.invoices')}>{sales.invoices}</Line>
      <Line label={t('closing.avoirs')}>{sales.avoirs}</Line>
      {series.map((item) => (
        <p key={item.code} className="text-[13px] text-ink2">
          <Figure>{item.first}</Figure> {t('closing.to')} <Figure>{item.last}</Figure>
        </p>
      ))}
      <div className="mt-1.5 border-t border-rule pt-1.5">
        <Line label={t('expense.ht')}>
          <Amount value={sales.ht} />
        </Line>
        {sales.tva.map((item) => (
          <Line
            key={item.code}
            label={
              <>
                {t('column.vat')} <Rate value={item.rate} />
              </>
            }
          >
            <Amount value={item.amount} />
          </Line>
        ))}
      </div>
      <Line label={t('expense.ttc')} strong ruled>
        <Amount value={sales.ttc} />
      </Line>
      <Line label={t('closing.running')}>
        <Amount value={figures.runningTotal} />
      </Line>
    </Box>
  );
}

/** Notes and coins, largest first. Without `onCount` they are only read. */
function Notes({
  coins,
  counts,
  onCount,
}: {
  coins: readonly Coin[];
  counts: Partial<Record<Coin, string>>;
  onCount?: (coin: Coin, typed: string) => void;
}) {
  const t = useT();
  const values = coins.map((coin) => multiply(coin, counts[coin] || '0'));
  return (
    <table
      className="w-full border-separate border-spacing-0"
      onKeyDown={(event) => {
        const step =
          event.key === 'Enter' || event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
        if (step === 0) return;
        const inputs = [...event.currentTarget.querySelectorAll('input')];
        const next = inputs[inputs.findIndex((input) => input === document.activeElement) + step];
        event.preventDefault();
        next?.focus();
        next?.select();
      }}
    >
      <thead>
        <tr>
          <th className={cx(HEAD, 'text-start')}>{t('closing.coins')}</th>
          <th className={cx(HEAD, 'figure-cell w-[110px]')}>{t('closing.count2')}</th>
          <th className={cx(HEAD, 'figure-cell w-[130px]')}>{t('closing.value')}</th>
        </tr>
      </thead>
      <tbody>
        {coins.map((coin, index) => (
          <tr key={coin}>
            <td className={CELL}>
              <Figure>{coin.replace(/^(\d)(\d{3})$/, '$1 $2')}</Figure> {t('dza')}
            </td>
            <td className={cx(CELL, 'figure-cell py-0')}>
              {onCount ? (
                <input
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={6}
                  autoFocus={index === 0}
                  aria-label={t('closing.countOf', { coin })}
                  className="figure figure-cell h-7 w-full border border-ink3 bg-sheet px-2 text-[16px]"
                  value={counts[coin] ?? ''}
                  onChange={(event) => {
                    onCount(coin, event.target.value.replace(/\D/g, ''));
                  }}
                />
              ) : (
                <Figure>{counts[coin] ?? '0'}</Figure>
              )}
            </td>
            <td className={cx(CELL, 'figure-cell text-figure')}>
              <Amount value={values[index] ?? '0'} />
            </td>
          </tr>
        ))}
        <tr className="font-semibold">
          <td className={cx(CELL, 'border-ink')} colSpan={2}>
            {t('closing.counted')}
          </td>
          <td className={cx(CELL, 'figure-cell border-ink text-figure')}>
            <Amount value={sum(values)} />
          </td>
        </tr>
      </tbody>
    </table>
  );
}

function DifferencePanel({ difference, isRounding }: { difference: string; isRounding: boolean }) {
  const t = useT();
  const even = isZero(difference);
  const size = isNegative(difference) ? negate(difference) : difference;
  return (
    <NetPanel
      label={t(isRounding ? 'closing.rounding' : 'closing.differenceTitle')}
      tone={even || isRounding ? 'even' : 'gap'}
      below={
        even || isRounding
          ? t(even ? 'closing.even' : 'closing.roundingHint')
          : t(isNegative(difference) ? 'closing.missing' : 'closing.extra', {
              amount: formatAmount(size),
            })
      }
    >
      {formatAmount(difference)}
    </NetPanel>
  );
}

const slotOf = (accountId: string, day: string) => `zaki.count.${accountId}.${day}`;
type Counts = Partial<Record<Coin, string>>;
function remembered(slot: string): Counts {
  try {
    return JSON.parse(sessionStorage.getItem(slot) ?? '{}') as Counts;
  } catch {
    return {};
  }
}

/** The evening count: what is in the drawer, against what should be. */
function CloseDay({ accountId }: { accountId: string }) {
  const preview = useApi(api.dailyClosings.preview, { query: { accountId } });
  if (preview.error) {
    return <ErrorNotice error={preview.error} onRetry={() => void preview.refetch()} />;
  }
  if (!preview.data) return <LoadingLine active />;
  return (
    <CountSheet
      key={preview.data.businessDate}
      preview={preview.data}
      onStale={() => void preview.refetch()}
    />
  );
}

function CountSheet({ preview, onStale }: { preview: Preview; onStale: () => void }) {
  const t = useT();
  const toast = useToast();
  const [, navigate] = useLocation();
  const { accountId, businessDate } = preview;
  const slot = slotOf(accountId, businessDate);
  const [counts, setCounts] = useState<Counts>(() => remembered(slot));
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const why = useRef<HTMLDivElement>(null);
  const counted = sum(preview.denominations.map((coin) => multiply(coin, counts[coin] || '0')));
  const difference = subtract(counted, preview.expected);
  const isRounding =
    !isZero(difference) &&
    compare(difference, negate(preview.rounding.missing)) >= 0 &&
    compare(difference, preview.rounding.extra) <= 0;
  const uneven = !isZero(difference) && !isRounding;
  const short = uneven && reason.trim().length < 5;
  const started = Object.values(counts).some((count) => count !== '');
  const close = useSureAction(api.dailyClosings.close, {
    refresh: [...MONEY, api.dailyClosings.list],
    onDone: (closing) => {
      sessionStorage.removeItem(slot);
      toast(t('closing.done', { number: closing.zNumber }));
      navigate(`${CLOSINGS}/${closing.id}`);
    },
  });
  const body = {
    accountId,
    businessDate,
    expected: preview.expected,
    counts: Object.fromEntries(
      preview.denominations.flatMap((coin) => {
        const count = Number(counts[coin] || 0);
        return count > 0 ? [[coin, count]] : [];
      }),
    ),
    ...(uneven ? { differenceReason: reason.trim() } : {}),
  };
  const run = (approval?: string) => {
    close.mutate(
      { body, ...(approval ? { approval } : {}) },
      {
        onError: (error) => {
          // Something was cashed in while counting: the new expected figure must be seen first.
          if (problemOf(error).code === 'treasury.expected_changed') onStale();
        },
      },
    );
  };
  useShortcuts([
    {
      combo: 'Escape',
      label: t('closing.later'),
      run: () => {
        navigate(CLOSINGS);
      },
    },
  ]);
  const asks = close.error !== null && approvableBy(close.error) !== undefined;
  return (
    <>
      <Workspace
        wide
        aside={
          <>
            <DaySales figures={preview} />
            {started && uneven && (
              <Box>
                <div ref={why}>
                  <TextAreaField
                    label={t('closing.reason')}
                    hint={t('closing.final')}
                    rows={2}
                    maxLength={500}
                    value={reason}
                    error={tried && short ? t('field.tooShort', { min: 5 }) : undefined}
                    onChange={(event) => {
                      setReason(event.target.value);
                    }}
                  />
                </div>
              </Box>
            )}
            {started && <DifferencePanel difference={difference} isRounding={isRounding} />}
          </>
        }
      >
        <div className="flex flex-wrap items-end justify-between gap-4 px-5 pt-4 pb-4">
          <div>
            <h1 className="text-title">{t('closing.one')}</h1>
            <p className="mt-1 text-ink2">
              <bdi>{preview.accountName}</bdi>, <DateText value={businessDate} />
              {compare(businessDate.replaceAll('-', ''), preview.coversFrom.replaceAll('-', '')) >
                0 && (
                <>
                  . {t('closing.covers')} <DateText value={preview.coversFrom} />
                </>
              )}
            </p>
          </div>
          <Chip>
            <Figure>Z {preview.zNumber}</Figure>
          </Chip>
        </div>
        {close.error && !asks && <ErrorNotice error={close.error} />}
        {!preview.canClose && <Notice tone="warn">{t('closing.cannot')}</Notice>}
        <div className="grid gap-x-8 gap-y-6 px-5 pb-6 min-[900px]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div>
            <ColumnTitle>{t('closing.countCash')}</ColumnTitle>
            <Notes
              coins={preview.denominations}
              counts={counts}
              onCount={(coin, typed) => {
                const next = { ...counts, [coin]: typed };
                setCounts(next);
                sessionStorage.setItem(slot, JSON.stringify(next));
              }}
            />
          </div>
          <div>
            <ColumnTitle>{t('closing.shouldHold')}</ColumnTitle>
            <Expected figures={preview} />
          </div>
        </div>
      </Workspace>
      {preview.canClose && (
        <PrimaryAction
          busy={close.isPending}
          onRun={() => {
            setTried(true);
            if (!started && isPositive(preview.expected)) {
              toast(t('closing.notCounted'), 'bad');
              return;
            }
            if (short) {
              setTimeout(() => why.current?.querySelector('textarea')?.focus());
              return;
            }
            run();
          }}
        >
          {t('closing.run')}
        </PrimaryAction>
      )}
      {asks && (
        <ApprovalDialog
          subject={{
            error: close.error,
            type: 'treasury_account',
            id: accountId,
            facts: { businessDate, expected: preview.expected, counted },
            figures: (
              <>
                {t('closing.differenceTitle')} <Amount value={difference} unit />
              </>
            ),
          }}
          onClose={() => {
            close.reset();
          }}
          onApproved={run}
        />
      )}
    </>
  );
}

/** A closed day, exactly as it was sealed. */
function ClosingPage({ id }: { id: string }) {
  const t = useT();
  const [, navigate] = useLocation();
  const query = useApi(api.dailyClosings.get, { params: { id } });
  useShortcuts([
    {
      combo: 'Escape',
      label: t('action.close'),
      run: () => {
        navigate(CLOSINGS);
      },
    },
  ]);
  if (query.error) return <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />;
  const closing: Closing | undefined = query.data;
  if (!closing) return <LoadingLine active />;
  const counts = Object.fromEntries(
    Object.entries(closing.counts ?? {}).map(([coin, count]) => [coin, String(count)]),
  ) as Counts;
  const coins = (Object.keys(counts) as Coin[]).toSorted((a, b) => compare(b, a));
  return (
    <Workspace
      wide
      aside={
        <>
          <DaySales figures={closing} />
          {closing.differenceReason && (
            <Box title={t('closing.reason')}>
              <p>
                <bdi>{closing.differenceReason}</bdi>
              </p>
            </Box>
          )}
          <DifferencePanel difference={closing.difference} isRounding={closing.isRounding} />
        </>
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-4 px-5 pt-4 pb-4">
        <div>
          <h1 className="text-title">
            {t('closing.one')} <Figure>{closing.zNumber}</Figure>
          </h1>
          <p className="mt-1 text-ink2">
            <bdi>{closing.accountName}</bdi>, <DateText value={closing.businessDate} />.{' '}
            {t('closing.closedAt')} <InstantText value={closing.closedAt} />
            {closing.closedBy && (
              <>
                , <bdi>{closing.closedBy}</bdi>
              </>
            )}
          </p>
        </div>
      </div>
      <div className="grid gap-x-8 gap-y-6 px-5 pb-6 min-[900px]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <div>
          <ColumnTitle>{t('closing.countedCash')}</ColumnTitle>
          {closing.counts ? (
            <Notes coins={coins} counts={counts} />
          ) : (
            <Line label={t('closing.counted')} strong>
              <Amount value={closing.counted} />
            </Line>
          )}
        </div>
        <div>
          <ColumnTitle>{t('closing.shouldHold')}</ColumnTitle>
          <Expected figures={closing} />
        </div>
      </div>
      <PrintAction
        endpoint={api.prints.dailyClosing}
        id={closing.id}
        papers={['THERMAL_80', 'THERMAL_58', 'A4']}
      />
      <p className="mt-auto px-5 py-3 text-[13px] text-ink2">
        {t('proof', { number: closing.sequenceNo })}{' '}
        <Figure>{closing.recordHash.slice(0, 16)}</Figure>{' '}
        <GoLink href="/fiscal/integrity">{t('proof.check')}</GoLink>
      </p>
    </Workspace>
  );
}
