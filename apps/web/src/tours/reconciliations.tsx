import {
  Amount,
  AmountField,
  Box,
  Button,
  DateText,
  EmptyState,
  EntryGrid,
  ErrorNotice,
  Figure,
  Line,
  LoadingLine,
  NetPanel,
  Quantity,
  Segmented,
  SelectField,
  TextAreaField,
  useCellFocus,
  useServerFieldErrors,
  useShortcuts,
  useToast,
  Workspace,
  type Column,
  type EntryColumn,
} from '@zaki/ui';
import { api, type TourDetail, type TourSummary } from '@zaki/contracts';
import { useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { useAction, useApi, useApiPages } from '../api.js';
import { add, isNegative, isPositive, isZero, subtract, typing } from '../decimal.js';
import { useSession } from '../session.js';
import { LedgerPage, PagedTable } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { figureCell } from '../stock/goods.js';
import { useWarehouses } from '../stock/use-warehouses.js';
import { AnomalyBox } from './anomalies.js';
import { useT } from './messages.js';
import { CHECKS, MOVED, TourChip, useFollow, VanName } from './parts.js';
import { isPhoneLost, useOfficeCashboxes } from './tour.js';

export function Reconciliations() {
  const [, params] = useRoute(`${CHECKS}/:id`);
  return params ? <CheckScreen key={params.id} id={params.id} /> : <CheckListPage />;
}

type Filter = 'RETURNED' | 'OPEN' | 'RECONCILED';

function CheckListPage() {
  const t = useT();
  const [filter, setFilter] = useState<Filter>('RETURNED');
  useFollow();
  const list = useApiPages(api.vanTours.list, { query: { status: filter } });
  const columns: Column<TourSummary>[] = [
    {
      key: 'van',
      header: t('van.title'),
      share: 1.5,
      cell: (row) => <VanName van={row.vehicle} />,
    },
    {
      key: 'date',
      header: t('field.date'),
      share: 1,
      cell: (row) => <DateText value={row.tourDate} />,
    },
    {
      key: 'driver',
      header: t('tour.driver'),
      share: 1.8,
      cell: (row) => <bdi>{row.driver.fullName}</bdi>,
    },
    {
      key: 'sold',
      header: t('tour.sold'),
      share: 1.3,
      figure: true,
      cell: (row) => <Amount value={row.soldTtc} />,
    },
    {
      key: 'collected',
      header: t('tour.collected'),
      share: 1.3,
      figure: true,
      cell: (row) => <Amount value={row.collected} />,
    },
    {
      key: 'state',
      header: t('list.state'),
      share: 1.4,
      cell: (row) => <TourChip status={row.status} />,
    },
  ];
  return (
    <LedgerPage
      title={t('page.tours.reconciliations')}
      hint={t('check.hint')}
      filters={
        <Segmented<Filter>
          label={t('list.state')}
          value={filter}
          options={(['RETURNED', 'OPEN', 'RECONCILED'] as const).map((value) => ({
            value,
            label: t(`check.filter.${value}`),
          }))}
          onChange={setFilter}
        />
      }
    >
      <PagedTable
        pages={list}
        label={t('page.tours.reconciliations')}
        columns={columns}
        rowKey={(row) => row.id}
        rowHref={(row) => `${CHECKS}/${row.id}`}
        empty={
          <EmptyState title={t(`check.none.${filter}`)}>
            {filter === 'RETURNED' && t('check.noneHint')}
          </EmptyState>
        }
      />
    </LedgerPage>
  );
}

function CheckScreen({ id }: { id: string }) {
  const query = useApi(api.vanTours.get, { params: { id } });
  if (query.data) return <Check key={query.data.version} tour={query.data} />;
  return (
    <div className="flex-1 bg-sheet">
      <LoadingLine active={query.isFetching} />
      {query.error && <ErrorNotice className="m-5" error={query.error} />}
    </div>
  );
}

interface CheckRow {
  readonly key: string;
  readonly productId: string;
  readonly lotId: string | null;
  readonly sku: string;
  readonly nameFr: string;
  readonly nameAr: string | null;
  readonly lotNumber: string | null;
  readonly loaded: string;
  /** Unknown when the phone was lost: the office works it out from what did arrive. */
  readonly known: {
    readonly sold: string;
    readonly free: string;
    readonly returned: string;
    readonly expected: string;
  } | null;
  /** By the driver. */
  readonly counted: string;
}

function rowsOf(tour: TourDetail): readonly CheckRow[] {
  if (tour.reconciliation)
    return tour.reconciliation.lines.map((line) => ({
      ...line,
      key: `${line.productId} ${line.lotId ?? ''}`,
      known: line,
    }));
  const rows = new Map<string, CheckRow>();
  for (const line of tour.loading?.lines ?? []) {
    const key = `${line.productId} ${line.lotId ?? ''}`;
    const loaded = add(rows.get(key)?.loaded ?? '0', line.received ?? line.quantity);
    rows.set(key, { ...line, key, loaded, known: null, counted: '0' });
  }
  return [...rows.values()];
}

/** The van is back: its goods and its cash against what they should be. */
function Check({ tour }: { tour: TourDetail }) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const { container } = useCellFocus();
  const { reconciliation: check } = tour;
  const isLost = isPhoneLost(tour);
  const mayCheck = (tour.status === 'RETURNED' || isLost) && can(api.vanTours.reconcile);
  const depots = useWarehouses().filter((item) => item.kind !== 'VAN' && item.canReceive);
  const cashboxes = useOfficeCashboxes();
  const [depot, setDepot] = useState('');
  const [cashbox, setCashbox] = useState('');
  const [recount, setRecount] = useState<ReadonlyMap<string, string>>(new Map());
  const [cash, setCash] = useState(() => money(check?.cash.counted));
  // Most vans of a lost phone carry no check: the office changes the zero when one is there.
  const [checks, setChecks] = useState(() => money(check?.checks.counted ?? '0'));
  const [charged, setCharged] = useState<Money>({ typed: '', wire: '0' });
  const [comment, setComment] = useState(check?.comment ?? '');
  const [tried, setTried] = useState(false);
  useShortcuts([
    {
      combo: 'Escape',
      label: t('action.close'),
      run: () => {
        navigate(CHECKS);
      },
    },
  ]);
  const rows = rowsOf(tour);
  const counted = (row: CheckRow) => recount.get(row.key) ?? row.counted;
  const gapOf = (row: CheckRow) => row.known && subtract(counted(row), row.known.expected);
  const gaps = rows.filter((row) => !isZero(gapOf(row) ?? '0'));
  const cashGap = check && cash.wire !== null ? subtract(cash.wire, check.cash.expected) : null;
  const isRecounted =
    recount.size > 0 ||
    (check !== null && (cash.wire !== check.cash.counted || checks.wire !== check.checks.counted));
  // The phone makes the driver explain any gap but centimes that nobody could pay in cash.
  const isRounding =
    check !== null &&
    check.comment === null &&
    cash.wire === check.cash.counted &&
    !isZero(check.cash.difference) &&
    check.lines.every(({ difference }) => isZero(difference));
  const isEven =
    check !== null && gaps.length === 0 && cashGap !== null && (isZero(cashGap) || isRounding);
  // A gap is explained by whoever signs the check.
  const needsComment = !isEven && comment.trim().length === 0;

  const reconcile = useAction(api.vanTours.reconcile, {
    refresh: MOVED,
    onDone: (done) => {
      toast(t('check.done', { number: done.number }));
      navigate(CHECKS);
    },
  });
  const refused = useServerFieldErrors(reconcile.error);
  const wrong = (field: Money, path: string) =>
    tried && field.wire === null
      ? t(field.typed.trim() === '' ? 'field.required' : 'field.invalid')
      : refused[path];
  const run = () => {
    setTried(true);
    if (window.document.activeElement instanceof HTMLElement) window.document.activeElement.blur();
    if (container.current?.querySelector('[aria-invalid="true"]')) return;
    if (cash.wire === null || checks.wire === null || charged.wire === null || needsComment) return;
    reconcile.mutate({
      params: { id: tour.id },
      body: {
        version: tour.version,
        toWarehouseId: depot || (depots.find((item) => item.isDefault) ?? depots[0])?.id || '',
        toCashboxId: cashbox || (cashboxes[0]?.id ?? ''),
        ...(isRecounted || isLost
          ? {
              counted: {
                lines: rows.map((row) => ({
                  productId: row.productId,
                  lotId: row.lotId,
                  quantity: counted(row),
                })),
                cash: cash.wire,
                checks: checks.wire,
              },
            }
          : {}),
        ...(isPositive(charged.wire) ? { chargedToDriver: charged.wire } : {}),
        ...(comment.trim() ? { comment: comment.trim() } : {}),
      },
    });
  };
  const figure = (
    key: 'sold' | 'free' | 'returned' | 'expected',
    className = '',
  ): EntryColumn<CheckRow> => ({
    key,
    header: t(`check.${key}`),
    share: 1,
    figure: true,
    cell: (row) =>
      row.known &&
      (isZero(row.known[key]) && key !== 'expected' ? (
        <span className="text-ink3">–</span>
      ) : (
        <Quantity value={row.known[key]} className={className} />
      )),
  });
  const columns: EntryColumn<CheckRow>[] = [
    {
      key: 'name',
      header: t('column.name'),
      share: 3,
      cell: (row) => (
        <span className="block min-w-0">
          <bdi className="block truncate">{name(row.nameFr, row.nameAr)}</bdi>
          <span className="block text-label text-ink2">
            <Figure>{row.sku}</Figure>
            {row.lotNumber && (
              <>
                {' '}
                {t('goods.lot')} <Figure>{row.lotNumber}</Figure>
              </>
            )}
          </span>
        </span>
      ),
    },
    {
      key: 'loaded',
      header: t('check.loaded'),
      share: 1,
      figure: true,
      cell: (row) => <Quantity value={row.loaded} />,
    },
    ...(check
      ? [figure('sold'), figure('free'), figure('returned'), figure('expected', 'font-semibold')]
      : []),
    {
      key: 'counted',
      header: t('check.counted'),
      share: 1.1,
      figure: true,
      cell: (row) => <Quantity value={counted(row)} className="font-semibold" />,
      ...(mayCheck
        ? {
            edit: figureCell<CheckRow>({
              label: (row) => t('check.countedOf', { product: row.sku }),
              value: counted,
              accept: (value) => !isNegative(value),
              onChange: (row, value) => {
                setRecount((current) => new Map(current).set(row.key, value));
              },
            }),
          }
        : {}),
    },
    ...(check
      ? [
          {
            key: 'gap',
            header: t('check.gap'),
            share: 0.9,
            figure: true,
            cell: (row: CheckRow) => {
              const gap = gapOf(row) ?? '0';
              return isZero(gap) ? (
                <Figure className="text-ok">0</Figure>
              ) : (
                <Quantity value={gap} className="font-semibold text-stamp" />
              );
            },
          },
        ]
      : []),
  ];
  return (
    <>
      <Workspace
        wide
        aside={
          <>
            <Box title={t('check.cash')}>
              {check && (
                <Line label={t('check.cashExpected')}>
                  <Amount value={check.cash.expected} />
                </Line>
              )}
              {mayCheck ? (
                <div className="mt-2 grid grid-cols-2 gap-3">
                  <AmountField
                    label={t('check.cashCounted')}
                    value={cash.typed}
                    error={wrong(cash, 'counted.cash')}
                    onChange={(typed, wire) => {
                      setCash({ typed, wire });
                    }}
                  />
                  <AmountField
                    label={t('check.checksCounted')}
                    value={checks.typed}
                    error={wrong(checks, 'counted.checks')}
                    onChange={(typed, wire) => {
                      setChecks({ typed, wire });
                    }}
                  />
                </div>
              ) : (
                check && (
                  <>
                    <Line label={t('check.cashCounted')}>
                      <Amount value={check.cash.counted} />
                    </Line>
                    <Line label={t('check.checksCounted')}>
                      <Amount value={check.checks.counted} />
                    </Line>
                    {isPositive(check.chargedToDriver) && (
                      <Line label={t('check.charged')}>
                        <Amount value={check.chargedToDriver} />
                      </Line>
                    )}
                    {check.stockDifferenceValue !== undefined && (
                      <Line label={t('check.stockValue')}>
                        <Amount value={check.stockDifferenceValue} />
                      </Line>
                    )}
                  </>
                )
              )}
            </Box>
            {mayCheck && (
              <Box title={t('check.destination')}>
                <div className="grid grid-cols-[3fr_2fr] gap-3">
                  <SelectField
                    label={t('check.toDepot')}
                    error={refused['toWarehouseId']}
                    value={depot || (depots.find((item) => item.isDefault) ?? depots[0])?.id || ''}
                    options={depots.map((item) => ({
                      value: item.id,
                      label: name(item.name, item.nameAr),
                    }))}
                    onChange={setDepot}
                  />
                  <SelectField
                    label={t('check.toCashbox')}
                    error={refused['toCashboxId']}
                    value={cashbox || (cashboxes[0]?.id ?? '')}
                    options={cashboxes.map((box) => ({
                      value: box.id,
                      label: name(box.name, box.nameAr),
                    }))}
                    onChange={setCashbox}
                  />
                </div>
              </Box>
            )}
            {mayCheck && (!isEven || refused['comment']) && (
              <Box title={t('check.explain')}>
                <div className="grid gap-3">
                  <TextAreaField
                    label={t('check.comment')}
                    maxLength={500}
                    value={comment}
                    error={tried && needsComment ? t('field.required') : refused['comment']}
                    onChange={(event) => {
                      setComment(event.target.value);
                    }}
                  />
                  <AmountField
                    label={t('check.charged')}
                    optional
                    hint={t('check.chargedHint')}
                    value={charged.typed}
                    error={wrong(charged, 'chargedToDriver')}
                    onChange={(typed, wire) => {
                      setCharged({ typed, wire: typed.trim() === '' ? '0' : wire });
                    }}
                  />
                </div>
              </Box>
            )}
            {!mayCheck && check?.comment && (
              <Box title={t('check.comment')}>
                <p>
                  <bdi>{check.comment}</bdi>
                </p>
              </Box>
            )}
            <AnomalyBox tourId={tour.id} />
            {cashGap !== null && (
              <NetPanel
                label={t(isRounding ? 'check.rounding' : 'check.cashGap')}
                tone={isEven ? 'even' : 'gap'}
                below={
                  gaps.length === 0
                    ? t('check.stockEven')
                    : t('check.stockGaps', { count: gaps.length })
                }
              >
                <Amount value={cashGap} />
              </NetPanel>
            )}
          </>
        }
      >
        <div className="flex flex-wrap items-start justify-between gap-4 px-5 pt-5 pb-4">
          <div>
            <h1 className="text-title">{t('check.title')}</h1>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-ink2">
              <TourChip status={tour.status} />
              <Figure className="font-semibold text-ink">{tour.vehicle.plate}</Figure>
              <bdi className="text-ink">{tour.driver.fullName}</bdi>
              <DateText value={tour.tourDate} />
              <Figure>{tour.number}</Figure>
            </p>
            {mayCheck && (
              <p className="mt-2 max-w-[70ch] text-ink2">
                {t(isLost ? 'check.lostHint' : 'check.countHint')}
              </p>
            )}
            {!mayCheck && !check && <p className="mt-2 text-ink2">{t('check.notYet')}</p>}
          </div>
          {mayCheck && check && isRecounted && (
            <Button
              variant="quiet"
              onClick={() => {
                setRecount(new Map());
                setCash(money(check.cash.counted));
                setChecks(money(check.checks.counted));
              }}
            >
              {t('check.driverCount')}
            </Button>
          )}
        </div>
        {reconcile.error && <ErrorNotice error={reconcile.error} />}
        {rows.length > 0 && (
          <EntryGrid
            label={t('check.title')}
            columns={columns}
            rows={rows}
            rowKey={(row) => row.key}
            rowTone={(row) => (isZero(gapOf(row) ?? '0') ? undefined : 'bad')}
            container={container}
            minWidth={690}
          />
        )}
      </Workspace>
      {mayCheck && (
        <PrimaryAction busy={reconcile.isPending} onRun={run}>
          {t('check.validate')}
        </PrimaryAction>
      )}
    </>
  );
}

/** What a person typed, and the figure it stands for. */
interface Money {
  readonly typed: string;
  readonly wire: string | null;
}
const money = (value: string | undefined): Money => ({
  typed: typing(value),
  wire: value ?? null,
});
