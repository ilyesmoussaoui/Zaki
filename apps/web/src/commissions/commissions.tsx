import {
  Amount,
  Box,
  Chip,
  cx,
  DataTable,
  EmptyState,
  ErrorNotice,
  Lanes,
  Line,
  NetPanel,
  useToast,
  Workspace,
  type Column,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { formatAmount } from '@zaki/i18n';
import { useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { useAction, useApi } from '../api.js';
import { isNegative, isZero, sum } from '../decimal.js';
import { useSession } from '../session.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { Detail, Mine } from './detail.js';
import { useT } from './messages.js';
import { COMMISSIONS, MonthNav, PLANS, useMonthName, usualMonth } from './month-nav.js';
import { CommissionTabs, Target, TONES } from './parts.js';
import { PlanEditor, Plans } from './plans.js';

export function Commissions() {
  const [location] = useLocation();
  const { can } = useSession();
  const [, one] = useRoute(`${COMMISSIONS}/:month/:repId/:planId`);
  const [, plan] = useRoute(`${PLANS}/:id`);
  const [, inMonth] = useRoute(`${COMMISSIONS}/:month`);
  if (plan) return <PlanEditor key={plan.id} id={plan.id} />;
  if (location === PLANS) return <Plans />;
  if (one) return <Detail key={`${one.repId}${one.planId}`} {...one} />;
  const month = /^\d{4}-\d{2}$/.test(inMonth?.month ?? '') ? inMonth?.month : usualMonth();
  if (!month) return null;
  return can(api.commissions.month) ? <Month month={month} /> : <Mine month={month} />;
}

type Row = Api.CommissionRow;
const SHOWS = ['all', 'OPEN', 'TO_PAY', 'PAID'] as const;
type Show = (typeof SHOWS)[number];
const totalOf = (rows: readonly Row[]) => sum(rows.map((row) => row.payable));

/** Who has earned what in one month. */
function Month({ month }: { month: string }) {
  const t = useT();
  const toast = useToast();
  const nameOf = useMonthName();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [show, setShow] = useState<Show>('all');
  const [asking, setAsking] = useState(false);
  const page = useApi(api.commissions.month, { params: { month } }, { keepPrevious: true });
  const validate = useAction(api.commissions.validate, {
    refresh: [api.commissions.month, api.commissions.detail],
    onDone: () => {
      setAsking(false);
      toast(t('month.validated'));
    },
  });
  const rows = page.data?.items ?? [];
  const inState = (key: Show) => (key === 'all' ? rows : rows.filter((r) => r.state === key));
  const ready = rows.filter((row) => row.state === 'OPEN' && row.blockedBy === null);
  const toPay = inState('TO_PAY');
  const mayValidate =
    page.data?.canValidate === true && ready.length > 0 && can(api.commissions.validate);
  const hasTargets = rows.some((row) => row.target !== null);
  const other = (row: Row) => sum([row.adjustment, row.carriedIn, row.correction]);

  const columns: Column<Row>[] = [
    {
      key: 'rep',
      header: t('month.rep'),
      share: 2.2,
      cell: (row) => (
        <span className="block py-1 leading-tight">
          <b className="font-semibold">
            <bdi>{row.rep.fullName}</bdi>
          </b>
          <span className="block text-label text-ink2">
            <bdi>{row.plan.name}</bdi>
          </span>
        </span>
      ),
    },
    {
      key: 'collected',
      header: t('month.collected'),
      figure: true,
      share: 1.3,
      cell: (row) => <Amount value={row.collected} />,
    },
    ...(hasTargets
      ? [
          {
            key: 'target',
            header: t('month.target'),
            share: 1.2,
            cell: (row: Row) => row.target && <Target done={row.collected} target={row.target} />,
          },
        ]
      : []),
    {
      key: 'commission',
      header: t('month.commission'),
      figure: true,
      share: 1.1,
      cell: (row) => <Amount value={row.commission} />,
    },
    {
      key: 'other',
      header: t('month.other'),
      figure: true,
      share: 1.1,
      cell: (row) =>
        !isZero(other(row)) && (
          <Amount value={other(row)} className={cx(isNegative(other(row)) && 'text-stamp')} />
        ),
    },
    {
      key: 'total',
      header: t('month.total'),
      figure: true,
      share: 1.2,
      cell: (row) => (
        <Amount
          value={row.total}
          className={cx('font-semibold', isNegative(row.total) && 'text-stamp')}
        />
      ),
    },
    {
      key: 'state',
      header: t('month.state'),
      share: 1.4,
      cell: (row) =>
        row.blockedBy ? (
          <span className="text-label font-medium text-warn">
            {t('month.blocked', { month: nameOf(row.blockedBy) })}
          </span>
        ) : (
          <Chip tone={TONES[row.state]}>{t(`state.${row.state}`)}</Chip>
        ),
    },
  ];
  const allOpen = rows.every((row) => row.state === 'OPEN');
  return (
    <Workspace
      aside={
        page.data && (
          <>
            <Box title={nameOf(month)}>
              <Line label={t('month.collected')}>
                <Amount value={page.data.totals.collected} />
              </Line>
              <Line label={t('month.commissions')} strong>
                <Amount value={page.data.totals.total} />
              </Line>
              {!isZero(page.data.totals.waiting) && (
                <Line label={t('month.waiting')} note={t('month.waitingNote')} ruled>
                  <Amount value={page.data.totals.waiting} />
                </Line>
              )}
            </Box>
            <NetPanel label={t(allOpen ? 'month.dueOpen' : 'month.due')} below={t('net.currency')}>
              {formatAmount(allOpen ? totalOf(rows) : totalOf(toPay))}
            </NetPanel>
          </>
        )
      }
    >
      <div className="flex flex-wrap items-end justify-between gap-4 px-6 pt-3 pb-4">
        <div>
          <CommissionTabs current="month" />
          <h1 className="mt-2 text-title">{t('page.sales.commissions')}</h1>
          <p className="mt-1 min-h-6 text-ink2">
            {page.data && t(page.data.canValidate ? 'month.over' : 'month.running')}
          </p>
        </div>
        <MonthNav
          month={month}
          onChange={(next) => {
            navigate(`${COMMISSIONS}/${next}`);
          }}
        />
      </div>
      <Lanes<Show>
        label={t('month.state')}
        value={show}
        onChange={setShow}
        lanes={SHOWS.map((key) => ({
          key,
          label: t(`month.${key}`),
          count: inState(key).length,
          amount: formatAmount(totalOf(inState(key))),
        }))}
      />
      <div className="px-6 pb-8">
        {page.error ? (
          <ErrorNotice className="mt-4" error={page.error} onRetry={() => void page.refetch()} />
        ) : (
          <DataTable
            label={t('page.sales.commissions')}
            minWidth={840}
            columns={columns}
            rows={page.data && inState(show)}
            rowKey={(row) => `${row.rep.id} ${row.plan.id}`}
            rowHref={(row) => `${COMMISSIONS}/${month}/${row.rep.id}/${row.plan.id}`}
            loading={page.isFetching}
            empty={
              <div className="pt-4">
                {rows.length === 0 ? (
                  <EmptyState title={t('month.none')}>{t('month.noneHint')}</EmptyState>
                ) : (
                  <EmptyState title={t('month.noneHere')} />
                )}
              </div>
            }
          />
        )}
      </div>
      {mayValidate && (
        <PrimaryAction
          onRun={() => {
            setAsking(true);
          }}
        >
          {t('month.validate')}
        </PrimaryAction>
      )}
      {asking && (
        <ConfirmDialog
          title={t('pair', { first: t('month.validate'), second: nameOf(month) })}
          confirm={t('month.validate')}
          error={validate.error}
          busy={validate.isPending}
          onConfirm={() => {
            validate.mutate({
              params: { month },
              body: {
                items: ready.map((row) => ({
                  salesRepId: row.rep.id,
                  planId: row.plan.id,
                  expected: row.total,
                })),
              },
            });
          }}
          onClose={() => {
            // The total may have moved: show the new one.
            if (validate.error) void page.refetch();
            validate.reset();
            setAsking(false);
          }}
        >
          <p>{t('month.validateText', { count: ready.length })}</p>
          <Line label={t('month.total')} strong ruled>
            <Amount value={totalOf(ready)} />
          </Line>
          <p className="text-ink2">{t('month.validateLate')}</p>
        </ConfirmDialog>
      )}
    </Workspace>
  );
}
