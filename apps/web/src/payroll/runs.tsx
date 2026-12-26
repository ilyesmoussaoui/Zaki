import { api, type api as Api } from '@zaki/contracts';
import { algiersDate, formatAmount } from '@zaki/i18n';
import {
  Amount,
  Box,
  Button,
  buttonClass,
  Chip,
  cx,
  DataTable,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  GoLink,
  Line,
  Link,
  LoadingLine,
  NetPanel,
  Notice,
  PageHead,
  Quantity,
  SearchField,
  CheckList,
  useShortcuts,
  Workspace,
  type Column,
} from '@zaki/ui';
import { useDeferredValue, useState } from 'react';
import { useLocation, useRoute } from 'wouter';
import { useAction, useApi } from '../api.js';
import { isNegative, isZero, share, subtract } from '../decimal.js';
import { fold } from '../messages.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { PayrollDesk, useChecks, useDownload, useFirst } from './frame.js';
import { MonthStrip, YearStepper, useArrows } from '../shared/months.js';
import { useT } from './messages.js';
import { PayslipDesk, PrintAll, slipHref } from './payslip.js';
import { PERIOD, shiftMonth, thisMonth, useCalendar, yearOf } from '../shared/calendar.js';

const HOME = '/payroll/payslips';

/** One address per month, and one per payslip. */
export function Payslips() {
  const [, params] = useRoute(`${HOME}/:id`);
  const id = params?.id;
  return (
    <PayrollDesk>
      {id && !PERIOD.test(id) ? <PayslipDesk key={id} id={id} /> : <MonthDesk asked={id} />}
    </PayrollDesk>
  );
}

const live = (run: Api.PayrollRunSummary) => run.status !== 'DISCARDED';

function MonthDesk({ asked }: { asked: string | undefined }) {
  const t = useT();
  const [, navigate] = useLocation();
  const { month } = useCalendar();
  const [picked, setPicked] = useState<string | null>(null);
  // The month to pay, until somebody asks for another one.
  const start = useApi(api.payrollRuns.list, { query: { year: yearOf(thisMonth()) } });
  const period = asked ?? start.data?.next;
  const year = period ? yearOf(period) : yearOf(thisMonth());
  const list = useApi(api.payrollRuns.list, { query: { year } }, { keepPrevious: true });

  const go = (to: string) => {
    setPicked(null);
    navigate(`${HOME}/${to}`, { replace: true });
  };
  const arrows = useArrows();
  useShortcuts(
    period
      ? [
          {
            combo: arrows.before,
            label: t('month.before'),
            run: () => {
              go(shiftMonth(period, -1));
            },
          },
          {
            combo: arrows.after,
            label: t('month.after'),
            run: () => {
              go(shiftMonth(period, 1));
            },
          },
        ]
      : [],
  );

  if (list.error ?? start.error) {
    return (
      <div className="flex-1 bg-sheet p-5">
        <ErrorNotice error={list.error ?? start.error} onRetry={() => void list.refetch()} />
      </div>
    );
  }
  if (!period || !list.data) {
    return (
      <div className="flex-1 bg-sheet">
        <LoadingLine active />
      </div>
    );
  }
  const runs = list.data.items
    .filter((run) => run.period === period && live(run))
    .sort((a, b) => a.runNo - b.runNo);
  const run = runs.find((item) => item.id === picked) ?? runs.at(-1);
  const head = (
    <>
      <div className="px-5 pt-4 pb-3.5">
        <PageHead
          title={
            <span className="block first-letter:uppercase">
              {t('run.title', { month: month(period) })}
            </span>
          }
          action={
            <YearStepper
              year={year}
              onChange={(next) => {
                go(`${next}${period.slice(4)}`);
              }}
            />
          }
        />
      </div>
      <MonthStrip
        year={year}
        current={period}
        onChoose={go}
        stateOf={(item) => {
          const last = list.data.items
            .filter((other) => other.period === item && live(other))
            .sort((a, b) => a.runNo - b.runNo)
            .at(-1);
          if (last?.status === 'VALIDATED') return { text: t('state.validated'), tone: 'ok' };
          if (last) return { text: t('state.toCheck'), tone: 'warn' };
          return { text: item === list.data.next ? t('state.toPrepare') : t('state.nothing') };
        }}
      />
      {runs.length > 1 && (
        <div role="group" aria-label={t('run.several')} className="flex flex-wrap gap-2 px-5 pt-3">
          {runs.map((item) => (
            <button
              key={item.id}
              type="button"
              aria-pressed={item === run}
              className={cx(
                'h-8 rounded-paper border px-3 text-[13px] font-medium',
                item === run ? 'border-ink bg-ink text-sheet' : 'border-ink3 hover:bg-well',
              )}
              onClick={() => {
                setPicked(item.id);
              }}
            >
              {item.correctsId ? t('run.correction', { count: item.runNo }) : t('run.ordinary')}
            </button>
          ))}
        </div>
      )}
    </>
  );
  return run ? (
    <RunSheet key={run.id} id={run.id} head={head} />
  ) : (
    <NoRun
      period={period}
      next={list.data.next}
      employees={list.data.employees}
      head={head}
      onOpen={go}
    />
  );
}

/** Nothing computed yet for this month: what will happen, and the key that does it. */
function NoRun({
  period,
  next,
  employees,
  head,
  onOpen,
}: {
  period: string;
  next: string;
  employees: number;
  head: React.ReactNode;
  onOpen: (period: string) => void;
}) {
  const t = useT();
  const { month } = useCalendar();
  const { can } = useSession();
  const prepare = useAction(api.payrollRuns.prepare, { refresh: [api.payrollRuns.list] });
  const ready = period === next;
  return (
    <Workspace>
      {head}
      <div className="px-5 py-5">
        {prepare.error && <ErrorNotice className="mb-4" error={prepare.error} />}
        {employees === 0 ? (
          <EmptyState
            title={t('run.nobody')}
            action={
              <Link href="/payroll/employees/new" className={buttonClass()}>
                {t('employee.new')}
              </Link>
            }
          >
            {t('run.nobodyHint')}
          </EmptyState>
        ) : ready ? (
          <EmptyState title={t('run.ready', { month: month(period) })}>
            {t('run.readyHint', { count: employees })}
          </EmptyState>
        ) : (
          <EmptyState
            title={t('run.none')}
            action={
              <Button
                onClick={() => {
                  onOpen(next);
                }}
              >
                {t('run.openNext', { month: month(next) })}
              </Button>
            }
          >
            {t('run.noneHint', { month: month(next) })}
          </EmptyState>
        )}
      </div>
      {ready && employees > 0 && can(api.payrollRuns.prepare) && (
        <PrimaryAction
          busy={prepare.isPending}
          onRun={() => {
            prepare.mutate({ body: { month: period } });
          }}
        >
          {t('run.prepare')}
        </PrimaryAction>
      )}
    </Workspace>
  );
}

function RunSheet({ id, head }: { id: string; head: React.ReactNode }) {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const { month } = useCalendar();
  const query = useApi(api.payrollRuns.get, { params: { id } });
  const run = query.data;
  const [typed, setTyped] = useState('');
  const [open, setOpen] = useState<'validate' | 'discard' | 'transfers' | 'print' | null>(null);
  const words = fold(useDeferredValue(typed)).split(/\s+/).filter(Boolean);
  const list = useFirst(
    run?.payslips.filter((slip) => {
      const text = fold(`${slip.code} ${slip.name} ${slip.nameAr ?? ''} ${slip.jobTitle ?? ''}`);
      return words.every((word) => text.includes(word));
    }),
  );
  const refresh = [api.payrollRuns.list, api.payrollRuns.get, api.payrollRuns.transfers];
  const recalculate = useAction(api.payrollRuns.recalculate, { refresh });
  const prepare = useAction(api.payrollRuns.prepare, { refresh });
  const checksOf = useChecks();

  if (!run) {
    return (
      <Workspace>
        {head}
        {query.error ? (
          <div className="p-5">
            <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
          </div>
        ) : (
          <LoadingLine active />
        )}
      </Workspace>
    );
  }
  const draft = run.status === 'CALCULATED' || run.status === 'DRAFT';
  const blocked = run.issues.some((issue) => issue.severity === 'BLOCKING');
  const close = () => {
    setOpen(null);
  };

  const columns: Column<Api.PayslipSummary>[] = [
    {
      key: 'name',
      header: t('column.employee'),
      share: 2.9,
      cell: (slip) => (
        <span className="flex gap-2">
          <bdi className="shrink-0">{name(slip.name, slip.nameAr)}</bdi>
          {slip.jobTitle && (
            <span dir="auto" className="min-w-0 truncate font-normal text-ink2">
              {slip.jobTitle}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'days',
      header: t('column.days'),
      share: 0.8,
      figure: true,
      cell: (slip) => <Quantity value={slip.workedDays} />,
    },
    {
      key: 'absence',
      header: t('column.absence'),
      share: 0.9,
      figure: true,
      cell: (slip) =>
        !isZero(slip.absenceHours) && (
          <span className="text-stamp">
            <Quantity value={slip.absenceHours} />
          </span>
        ),
    },
    {
      key: 'gross',
      header: t('column.gross'),
      share: 1.3,
      figure: true,
      cell: (slip) => <Amount value={slip.gross} />,
    },
    {
      key: 'contributions',
      header: t('column.contributions'),
      share: 1.15,
      figure: true,
      cell: (slip) => <Amount value={slip.employeeContributions} />,
    },
    {
      key: 'irg',
      header: 'IRG',
      share: 1.1,
      figure: true,
      cell: (slip) => <Amount value={slip.irg} />,
    },
    {
      key: 'other',
      header: t('column.other'),
      share: 1.2,
      figure: true,
      cell: (slip) => !isZero(slip.otherDeductions) && <Amount value={slip.otherDeductions} />,
    },
    {
      key: 'net',
      header: t('column.net'),
      share: 1.35,
      figure: true,
      cell: (slip) => <Amount value={slip.net} className="font-semibold" />,
    },
    {
      key: 'change',
      header: t('column.change'),
      share: 1.15,
      figure: true,
      cell: (slip) => <Change slip={slip} />,
    },
  ];

  return (
    <Workspace
      wide
      aside={
        <>
          {(run.issues.length > 0 || draft) && (
            <Box title={t(draft ? 'run.before' : 'run.noticed')}>
              {run.issues.length === 0 ? (
                <p className="flex items-baseline gap-2.5 text-ok">
                  <span aria-hidden className="size-2.5 shrink-0 rounded-full bg-ok" />
                  {t('run.allGood')}
                </p>
              ) : (
                <div className="max-h-[290px] overflow-y-auto pe-1">
                  <CheckList
                    checks={checksOf(run.issues, (issue) => {
                      if (issue.code === 'missing_punches')
                        return (
                          <GoLink href={`/payroll/attendance/${run.period}`}>{t('go.days')}</GoLink>
                        );
                      if (issue.code === 'formula_error')
                        return <GoLink href="/payroll/rubriques">{t('go.rubrique')}</GoLink>;
                      return (
                        issue.employeeId && (
                          <GoLink href={`/payroll/employees/${issue.employeeId}`}>
                            {t('go.file')}
                          </GoLink>
                        )
                      );
                    })}
                  />
                </div>
              )}
            </Box>
          )}
          <Box title={t('cost.title')}>
            <CostBar totals={run.totals} />
          </Box>
          {draft ? (
            can(api.payrollRuns.recalculate) && (
              <Box>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Button
                    busy={recalculate.isPending}
                    onClick={() => {
                      recalculate.mutate({ params: { id }, body: { version: run.version } });
                    }}
                  >
                    {t('run.recalculate')}
                  </Button>
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setOpen('discard');
                    }}
                  >
                    {t('run.discard')}
                  </Button>
                </div>
                <p className="mt-2 text-label text-ink2">{t('run.recalculateHint')}</p>
              </Box>
            )
          ) : (
            <Box title={t('run.after')}>
              <div className="grid gap-2">
                <Button
                  onClick={() => {
                    setOpen('print');
                  }}
                >
                  {t('print.all', { count: run.slips })}
                </Button>
                {can(api.payrollRuns.prepare) && (
                  <Button
                    variant="quiet"
                    className="justify-self-start"
                    busy={prepare.isPending}
                    onClick={() => {
                      prepare.mutate({ body: { month: run.period } });
                    }}
                  >
                    {t('run.correct')}
                  </Button>
                )}
              </div>
              <p className="mt-1 text-label text-ink2">
                {run.validatedAt && (
                  <>
                    {t('run.validatedOn')} <DateText value={algiersDate(run.validatedAt)} />
                    {run.validatedBy && (
                      <>
                        , <bdi>{run.validatedBy}</bdi>
                      </>
                    )}
                    .{' '}
                  </>
                )}
                {t('run.correctHint')}
              </p>
            </Box>
          )}
          <NetPanel
            label={t(run.correctsId ? 'run.netDifference' : 'run.net')}
            below={t('run.people', { count: run.slips })}
          >
            {formatAmount(run.totals.net)}
          </NetPanel>
        </>
      }
    >
      {head}
      <div className="px-5 pb-5">
        {(recalculate.error ?? prepare.error) && (
          <ErrorNotice className="mt-4" error={recalculate.error ?? prepare.error} />
        )}
        {run.correctsId && (
          <Notice className="mt-4" tone="info">
            {t('run.correctionHint')}
          </Notice>
        )}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 py-3">
          <SearchField label={t('run.search')} value={typed} onChange={setTyped} />
          <Chip tone={draft ? 'warn' : 'ok'}>{t(draft ? 'state.toCheck' : 'state.validated')}</Chip>
        </div>
        <DataTable
          label={t('run.title', { month: month(run.period) })}
          minWidth={900}
          columns={columns}
          rows={list.shown}
          rowKey={(slip) => slip.id}
          rowHref={(slip) => slipHref(slip.id)}
          loading={query.isFetching}
          empty={<EmptyState title={t('employee.none')} />}
        />
        {list.more && (
          <Button className="mt-4" onClick={list.showMore}>
            {t('action.loadMore')}
          </Button>
        )}
      </div>
      {draft && !blocked && can(api.payrollRuns.validate) && (
        <PrimaryAction
          onRun={() => {
            setOpen('validate');
          }}
        >
          {t('run.validate')}
        </PrimaryAction>
      )}
      {run.status === 'VALIDATED' && (
        <PrimaryAction
          onRun={() => {
            setOpen('transfers');
          }}
        >
          {t('transfers.open')}
        </PrimaryAction>
      )}
      {open === 'validate' && <ValidateDialog run={run} onClose={close} />}
      {open === 'discard' && <DiscardDialog run={run} onClose={close} />}
      {open === 'transfers' && <TransfersDialog run={run} onClose={close} />}
      {open === 'print' && <PrintAll run={run} onClose={close} />}
    </Workspace>
  );
}

/** What moved since last month, because an error in a payroll shows there first. */
function Change({ slip }: { slip: Api.PayslipSummary }) {
  const t = useT();
  if (slip.previousNet === null)
    return <span className="text-label font-medium text-carbon">{t('change.new')}</span>;
  const change = subtract(slip.net, slip.previousNet);
  if (isZero(change)) return <span className="text-ink3">=</span>;
  return (
    <span className="text-ink2">
      <Figure>
        {isNegative(change) ? '' : '+'}
        {formatAmount(change)}
      </Figure>
    </span>
  );
}

/** Where each dinar of the month goes: to the person, to the tax office, to social security. */
function CostBar({ totals }: { totals: Api.PayrollRunSummary['totals'] }) {
  const t = useT();
  const parts = [
    { key: 'net', value: totals.net, color: 'bg-carbon' },
    { key: 'deductions', value: totals.otherDeductions, color: 'bg-rule' },
    { key: 'irg', value: totals.irg, color: 'bg-ink' },
    { key: 'employee', value: totals.employeeContributions, color: 'bg-ink3' },
    { key: 'employer', value: totals.employerContributions, color: 'bg-transfert' },
  ] as const;
  const shown = parts.filter((part) => !isZero(part.value));
  return (
    <>
      {!isNegative(totals.cost) && (
        <div aria-hidden className="mt-1 mb-2.5 flex h-3.5 gap-px">
          {shown.map((part) => (
            <span
              key={part.key}
              className={part.color}
              style={{ inlineSize: `${share(part.value, totals.cost)}%` }}
            />
          ))}
        </div>
      )}
      {shown.map((part) => (
        <Line
          key={part.key}
          label={
            <span className="flex items-baseline gap-2">
              <span aria-hidden className={cx('size-2.5 shrink-0', part.color)} />
              {t(`cost.${part.key}`)}
            </span>
          }
        >
          <Amount value={part.value} />
        </Line>
      ))}
      <Line strong ruled label={t('cost.total')}>
        <Amount value={totals.cost} />
      </Line>
    </>
  );
}

function ValidateDialog({ run, onClose }: { run: Api.PayrollRun; onClose: () => void }) {
  const t = useT();
  const { month } = useCalendar();
  const [, navigate] = useLocation();
  const validate = useAction(api.payrollRuns.validate, {
    refresh: [
      api.payrollRuns.list,
      api.payrollRuns.get,
      api.payslips.get,
      api.employees.get,
      api.payrollDeclarations.year,
      api.attendance.month,
    ],
    onDone: () => {
      onClose();
      // Without a month the page moves to the next one to pay. The payslips to print are here.
      navigate(`${HOME}/${run.period}`, { replace: true });
    },
  });
  return (
    <Dialog
      title={t('validate.title', { month: month(run.period) })}
      onClose={onClose}
      onSubmit={() => {
        validate.mutate({
          params: { id: run.id },
          body: { version: run.version, net: run.totals.net },
        });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={validate.isPending}>
            {t('run.validate')}
          </Button>
        </>
      }
    >
      {validate.error && <ErrorNotice error={validate.error} />}
      <div>
        <Line label={t('run.people', { count: run.slips })}>
          <Amount value={run.totals.net} />
        </Line>
        <Line label={t('validate.irg')}>
          <Amount value={run.totals.irg} />
        </Line>
      </div>
      {run.issues.length > 0 && (
        <Notice tone="warn">{t('validate.warnings', { count: run.issues.length })}</Notice>
      )}
      <p className="text-ink2">{t('validate.hint')}</p>
    </Dialog>
  );
}

function DiscardDialog({ run, onClose }: { run: Api.PayrollRun; onClose: () => void }) {
  const t = useT();
  const discard = useAction(api.payrollRuns.discard, {
    refresh: [api.payrollRuns.list],
    onDone: onClose,
  });
  return (
    <Dialog
      title={t('discard.title')}
      onClose={onClose}
      onSubmit={() => {
        discard.mutate({ params: { id: run.id }, body: { version: run.version } });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="danger" busy={discard.isPending}>
            {t('run.discard')}
          </Button>
        </>
      }
    >
      {discard.error && <ErrorNotice error={discard.error} />}
      <p>{t('discard.hint')}</p>
    </Dialog>
  );
}

function TransfersDialog({ run, onClose }: { run: Api.PayrollRun; onClose: () => void }) {
  const t = useT();
  const checksOf = useChecks();
  const { download, busy } = useDownload();
  const query = useApi(api.payrollRuns.transfers, { params: { id: run.id } });
  const answer = query.data;
  return (
    <Dialog
      title={t('transfers.title')}
      onClose={onClose}
      onSubmit={() => {
        if (answer && answer.count > 0) void download(api.payrollRuns.transferFile, run.id);
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.close')}</Button>
          <Button
            type="submit"
            variant="primary"
            busy={busy}
            disabled={!answer || answer.count === 0}
          >
            {t('transfers.download')}
          </Button>
        </>
      }
    >
      {query.error && <ErrorNotice error={query.error} />}
      <LoadingLine active={query.isFetching} />
      {answer && (
        <>
          <Line strong label={t('transfers.count', { count: answer.count })}>
            <Amount value={answer.total} />
          </Line>
          <p className="text-ink2">{t('transfers.hint')}</p>
          {answer.issues.length > 0 && (
            <section>
              <h3 className="border-b border-ink pb-1.5 text-[15px]">{t('transfers.apart')}</h3>
              <CheckList
                checks={checksOf(
                  answer.issues,
                  (issue) =>
                    issue.employeeId && (
                      <GoLink href={`/payroll/employees/${issue.employeeId}`}>
                        {t('go.file')}
                      </GoLink>
                    ),
                )}
              />
            </section>
          )}
        </>
      )}
    </Dialog>
  );
}
