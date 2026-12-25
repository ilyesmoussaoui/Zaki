import { api, type api as Api } from '@zaki/contracts';
import { formatAmount } from '@zaki/i18n';
import {
  Amount,
  Box,
  Button,
  CheckField,
  CheckList,
  cx,
  DataTable,
  DateField,
  DateText,
  EmptyState,
  ErrorNotice,
  Figure,
  GoLink,
  Line,
  LinkTabs,
  LoadingLine,
  Lookup,
  NetPanel,
  PageHead,
  Quantity,
  Rate,
  Segmented,
  useToast,
  Workspace,
  type Column,
} from '@zaki/ui';
import { useDeferredValue, useState, type ReactNode } from 'react';
import { useRoute } from 'wouter';
import { useAction, useApi } from '../api.js';
import { isZero } from '../decimal.js';
import { useSession } from '../session.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useEmployeeName } from './employee-name.js';
import { PayrollDesk, useChecks, useDownload, useFirst, useSchemeName } from './frame.js';
import { MonthStrip, YearStepper } from '../shared/months.js';
import { useT } from './messages.js';
import { shiftMonth, thisMonth, today, useCalendar, yearOf } from '../shared/calendar.js';

const HOME = '/payroll/declarations';
type Fund = 'CNAS' | 'CACOBATPH';

export function Declarations() {
  const [, params] = useRoute(`${HOME}/:kind`);
  const kind = params?.kind;
  return (
    <PayrollDesk>{kind === 'das' ? <Das /> : kind === 'ats' ? <Ats /> : <Monthly />}</PayrollDesk>
  );
}

function Head({ current, action }: { current: string; action?: ReactNode }) {
  const t = useT();
  return (
    <div className="px-5 pt-4">
      <PageHead title={t('page.payroll.declarations')} action={action} />
      <LinkTabs
        label={t('page.payroll.declarations')}
        current={current}
        items={[
          { href: HOME, label: t('declare.monthly') },
          { href: `${HOME}/das`, label: t('declare.das') },
          { href: `${HOME}/ats`, label: t('declare.ats') },
        ]}
      />
    </div>
  );
}

/** Produces a file, keeps it, and hands it over at once. */
function useProduce() {
  const t = useT();
  const toast = useToast();
  const { download, busy } = useDownload();
  return {
    busy,
    hand: ({ items }: { items: readonly { id: string }[] }) => {
      void (async () => {
        for (const file of items) await download(api.payrollDeclarations.download, file.id);
        toast(t('declare.produced', { count: items.length }));
      })();
    },
  };
}

const lastClosedMonth = () => shiftMonth(thisMonth(), -1);

function Monthly() {
  const t = useT();
  const { can } = useSession();
  const schemeName = useSchemeName();
  const { month } = useCalendar();
  const [period, setPeriod] = useState(lastClosedMonth);
  const year = yearOf(period);
  const query = useApi(api.payrollDeclarations.year, { query: { year } }, { keepPrevious: true });
  const { hand, busy } = useProduce();
  const produce = useAction(api.payrollDeclarations.exportMonth, {
    refresh: [api.payrollDeclarations.year],
    onDone: hand,
  });
  const data = query.data;
  const chosen = data?.months.find((item) => item.period === period);
  const funds = [...new Set(chosen?.lines.map((line) => line.fund) ?? [])];
  const half = Number(period.slice(5)) <= 6 ? 1 : 2;
  const taxes = data?.halfYears.find((item) => item.half === half);
  const head = (
    <>
      <Head
        current={HOME}
        action={
          <YearStepper
            year={year}
            onChange={(next) => {
              setPeriod(`${next}${period.slice(4)}`);
            }}
          />
        }
      />
      <MonthStrip
        year={year}
        current={period}
        onChoose={setPeriod}
        stateOf={(item) => {
          const line = data?.months.find((other) => other.period === item);
          if (!line?.validated) return { text: t('state.nothing') };
          const produced = data?.produced.some(
            (file) =>
              file.period === item && (file.kind === 'CNAS_MONTHLY' || file.kind === 'CACOBATPH'),
          );
          return produced
            ? { text: t('declare.fileMade'), tone: 'ok' }
            : { text: t('declare.toDeclare'), tone: 'warn' };
        }}
      />
    </>
  );
  if (query.error) {
    return (
      <Workspace>
        {head}
        <div className="p-5">
          <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
        </div>
      </Workspace>
    );
  }
  return (
    <Workspace
      aside={
        <>
          {taxes && taxes.taxes.some((tax) => !isZero(tax.amount)) && (
            <Box title={t(half === 1 ? 'declare.half1' : 'declare.half2', { year: String(year) })}>
              {taxes.taxes.map((tax) => (
                <Line
                  key={tax.scheme}
                  label={schemeName(tax.scheme)}
                  note={
                    <>
                      <Rate value={tax.rate} /> × <Amount value={taxes.base} />
                    </>
                  }
                >
                  <Amount value={tax.amount} />
                </Line>
              ))}
            </Box>
          )}
          <Produced files={(data?.produced ?? []).filter((file) => file.kind !== 'DAS')} />
          {chosen?.validated && (
            <NetPanel
              label={t('declare.toPay')}
              below={
                chosen.dueOn ? (
                  <>
                    {t('declare.before')} <DateText value={chosen.dueOn} />
                  </>
                ) : (
                  t('declare.noDate')
                )
              }
            >
              {formatAmount(chosen.total)}
            </NetPanel>
          )}
        </>
      }
    >
      {head}
      <LoadingLine active={query.isFetching} />
      <div className="px-5 pb-6">
        {produce.error && <ErrorNotice className="mt-4" error={produce.error} />}
        {!chosen?.validated ? (
          <div className="mt-5">
            <EmptyState title={t('declare.notValidated', { month: month(period) })}>
              {t('declare.notValidatedHint')}
            </EmptyState>
          </div>
        ) : (
          <>
            <dl className="flex gap-x-9 py-4">
              {(
                [
                  ['declare.headcount', chosen.headcount],
                  ['declare.entries', chosen.entries],
                  ['declare.exits', chosen.exits],
                ] as const
              ).map(([key, value]) => (
                <div key={key}>
                  <dt className="text-label text-ink2">{t(key)}</dt>
                  <dd className="text-name font-semibold">
                    <Figure>{value}</Figure>
                  </dd>
                </div>
              ))}
            </dl>
            <div className="relative overflow-x-auto" tabIndex={-1}>
              <table
                aria-label={t('declare.monthly')}
                className="w-full min-w-[640px] table-fixed border-separate border-spacing-0"
              >
                <colgroup>
                  {[34, 18, 16, 16, 16].map((width, index) => (
                    <col key={index} style={{ width: `${width}%` }} />
                  ))}
                </colgroup>
                <thead>
                  <tr>
                    {(
                      [
                        'declare.contribution',
                        'declare.base',
                        'declare.employee',
                        'declare.employer',
                        'declare.total',
                      ] as const
                    ).map((key, index) => (
                      <th
                        key={key}
                        scope="col"
                        className={cx(
                          'border-y border-ink px-2 py-1.5 text-label font-medium text-ink2 first:ps-0 last:pe-0',
                          index === 0 ? 'text-start' : 'figure-cell',
                        )}
                      >
                        {t(key)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {chosen.lines.map((line) => (
                    <tr key={line.scheme}>
                      <td className="border-b border-rule2 py-2.5">
                        <b className="font-semibold">{schemeName(line.scheme)}</b>
                        <span className="block text-label text-ink2">
                          {t('run.people', { count: line.headcount })}
                        </span>
                      </td>
                      <td className="figure-cell border-b border-rule2 px-2 text-figure">
                        <Amount value={line.base} />
                      </td>
                      <Share amount={line.employee} rate={line.employeeRate} />
                      <Share amount={line.employer} rate={line.employerRate} />
                      <td className="figure-cell border-b border-rule2 ps-2 text-figure font-semibold">
                        <Amount value={line.total} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-ink2">
              {t('declare.irg')} <Amount value={chosen.irg} className="font-semibold text-ink" />.{' '}
              {t('declare.irgHint')}
            </p>
            {can(api.payrollDeclarations.exportMonth) && funds.includes('CACOBATPH') && (
              <Button
                className="mt-5"
                busy={produce.isPending || busy}
                onClick={() => {
                  produce.mutate({ body: { month: period, fund: 'CACOBATPH' } });
                }}
              >
                {t('declare.make', { fund: 'CACOBATPH' })}
              </Button>
            )}
          </>
        )}
      </div>
      {chosen?.validated && can(api.payrollDeclarations.exportMonth) && (
        <PrimaryAction
          busy={produce.isPending || busy}
          onRun={() => {
            produce.mutate({ body: { month: period, fund: 'CNAS' } });
          }}
        >
          {t('declare.make', { fund: 'CNAS' })}
        </PrimaryAction>
      )}
    </Workspace>
  );
}

function Share({ amount, rate }: { amount: string; rate: string | null }) {
  return (
    <td className="figure-cell border-b border-rule2 px-2 text-figure">
      <Amount value={amount} />
      {rate && (
        <span className="block text-label text-ink2">
          <Rate value={rate} />
        </span>
      )}
    </td>
  );
}

/** Every file handed out, still as it was that day. */
function Produced({ files }: { files: readonly Api.ProducedFile[] }) {
  const t = useT();
  const { month } = useCalendar();
  const { download, busy } = useDownload();
  return (
    <Box title={t('declare.files')}>
      {files.length === 0 ? (
        <p className="text-ink2">{t('declare.noFiles')}</p>
      ) : (
        <ul className="max-h-[300px] overflow-y-auto">
          {files.map((file) => (
            <li
              key={file.id}
              className="flex items-baseline justify-between gap-3 border-b border-rule2 py-2 last:border-0"
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">
                  <bdi>{file.employeeName ?? t(`file.${file.kind}`)}</bdi>
                </span>
                <span className="block truncate text-label text-ink2">
                  <span className="first-letter:uppercase">
                    {/^\d{4}-\d{2}$/.test(file.period) ? month(file.period) : file.period}
                  </span>
                </span>
              </span>
              <button
                type="button"
                disabled={busy}
                aria-label={`${t('declare.open')} ${file.fileName}`}
                className="shrink-0 font-medium text-carbon underline underline-offset-3"
                onClick={() => void download(api.payrollDeclarations.download, file.id)}
              >
                {t('declare.open')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Box>
  );
}

function Das() {
  const t = useT();
  const { can } = useSession();
  const checksOf = useChecks();
  const { shortMonth } = useCalendar();
  // Declared in January for the year before.
  const [year, setYear] = useState(() => yearOf(shiftMonth(thisMonth(), -2)));
  const [fund, setFund] = useState<Fund>('CNAS');
  const [complementary, setComplementary] = useState(false);
  const query = useApi(api.payrollDeclarations.das, { query: { year, fund } });
  const past = useApi(api.payrollDeclarations.year, { query: { year } });
  const { hand, busy } = useProduce();
  const produce = useAction(api.payrollDeclarations.exportDas, {
    refresh: [api.payrollDeclarations.year],
    onDone: hand,
  });
  const das = query.data;
  const list = useFirst(das?.rows);
  const blocked = das?.issues.some((issue) => issue.severity === 'BLOCKING') ?? true;
  const quarter = (index: number): Column<Api.Das['rows'][number]> => ({
    key: `q${index}`,
    header: t('das.quarter', { count: index + 1 }),
    share: 1.15,
    figure: true,
    cell: (row) => {
      const part = row.quarters[index];
      if (!part || (isZero(part.amount) && isZero(part.days))) return null;
      return (
        <>
          <Amount value={part.amount} />
          <span className="block text-label text-ink2">
            <Quantity value={part.days} /> {t('das.day')}
          </span>
        </>
      );
    },
  });
  const columns: Column<Api.Das['rows'][number]>[] = [
    {
      key: 'name',
      header: t('column.employee'),
      share: 2.1,
      cell: (row) => <bdi>{row.name}</bdi>,
    },
    {
      key: 'number',
      header: t('das.number'),
      share: 1.2,
      cell: (row) =>
        row.socialSecurityNo ? (
          <Figure>{row.socialSecurityNo}</Figure>
        ) : (
          <span className="text-stamp">{t('das.noNumber')}</span>
        ),
    },
    ...[0, 1, 2, 3].map(quarter),
    {
      key: 'total',
      header: t('das.total'),
      share: 1.2,
      figure: true,
      cell: (row) => <Amount value={row.total} className="font-semibold" />,
    },
  ];
  return (
    <Workspace
      wide
      aside={
        das && (
          <>
            <Box title={t('das.before')}>
              {das.issues.length === 0 ? (
                <p className="text-ok">{t('das.ready')}</p>
              ) : (
                <div className="max-h-[320px] overflow-y-auto pe-1">
                  <CheckList
                    checks={checksOf(das.issues, (issue) =>
                      issue.employeeId ? (
                        <GoLink href={`/payroll/employees/${issue.employeeId}/edit`}>
                          {t('employee.fill')}
                        </GoLink>
                      ) : (
                        <GoLink href="/payroll/rules">{t('employee.fill')}</GoLink>
                      ),
                    )}
                  />
                </div>
              )}
              <div className="mt-2 border-t border-rule2 pt-2">
                <CheckField
                  label={t('das.complementary')}
                  hint={t('das.complementaryHint')}
                  checked={complementary}
                  onChange={setComplementary}
                />
              </div>
            </Box>
            <Produced files={(past.data?.produced ?? []).filter((file) => file.kind === 'DAS')} />
            <NetPanel
              label={t('das.salaries')}
              below={
                <>
                  {t('run.people', { count: das.headcount })}
                  {das.dueOn && (
                    <>
                      {t('list.comma')}
                      {t('das.due')} <DateText value={das.dueOn} />
                    </>
                  )}
                </>
              }
            >
              {formatAmount(das.total)}
            </NetPanel>
          </>
        )
      }
    >
      <Head current={`${HOME}/das`} action={<YearStepper year={year} onChange={setYear} />} />
      <div className="flex-1 border-t border-ink px-5 pt-4 pb-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <Segmented
            label={t('field.contributionFund')}
            value={fund}
            options={[
              { value: 'CNAS', label: 'CNAS' },
              { value: 'CACOBATPH', label: 'CACOBATPH' },
            ]}
            onChange={setFund}
          />
          {das && (
            <ol aria-label={t('das.months')} className="flex gap-px">
              {Array.from({ length: 12 }, (_, index) => {
                const has = das.monthsValidated.includes(index + 1);
                const label = shortMonth(`${year}-${String(index + 1).padStart(2, '0')}`);
                return (
                  <li
                    key={index}
                    title={label}
                    className={cx(
                      'grid h-6 min-w-6 place-items-center px-1 text-label',
                      has ? 'bg-ok-wash text-ok' : 'bg-well text-ink3',
                    )}
                  >
                    <Figure>{index + 1}</Figure>
                    <span className="sr-only">
                      {label}: {t(has ? 'state.validated' : 'state.nothing')}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </div>
        {(query.error ?? produce.error) && (
          <ErrorNotice className="mb-4" error={query.error ?? produce.error} />
        )}
        {!query.error && (
          <DataTable
            minWidth={880}
            label={t('declare.das')}
            columns={columns}
            rows={list.shown}
            rowKey={(row) => row.employeeId}
            loading={query.isFetching}
            empty={<EmptyState title={t('das.none')}>{t('das.noneHint')}</EmptyState>}
          />
        )}
        {list.more && (
          <Button className="mt-4" onClick={list.showMore}>
            {t('action.loadMore')}
          </Button>
        )}
      </div>
      {das && das.rows.length > 0 && !blocked && can(api.payrollDeclarations.exportDas) && (
        <PrimaryAction
          busy={produce.isPending || busy}
          onRun={() => {
            produce.mutate({ body: { year, fund, complementary } });
          }}
        >
          {t('das.make')}
        </PrimaryAction>
      )}
    </Workspace>
  );
}

function Ats() {
  const t = useT();
  const nameOf = useEmployeeName();
  const { can } = useSession();
  const checksOf = useChecks();
  const { month } = useCalendar();
  const [person, setPerson] = useState<Api.EmployeeSummary | null>(null);
  const [typed, setTyped] = useState('');
  const q = useDeferredValue(typed.trim());
  const people = useApi(
    api.employees.list,
    { query: { q, status: 'ALL' } },
    { enabled: q !== '' && person === null, keepPrevious: true },
  );
  const [lastWorkedOn, setLastWorkedOn] = useState(today());
  const [resumedOn, setResumedOn] = useState('');
  const iso = /^\d{4}-\d{2}-\d{2}$/;
  const asked = {
    employeeId: person?.id ?? '',
    lastWorkedOn,
    ...(iso.test(resumedOn) ? { resumedOn } : {}),
  };
  const query = useApi(
    api.payrollDeclarations.ats,
    { query: asked },
    { enabled: person !== null && iso.test(lastWorkedOn), keepPrevious: true },
  );
  const { hand, busy } = useProduce();
  const produce = useAction(api.payrollDeclarations.exportAts, {
    refresh: [api.payrollDeclarations.year],
    onDone: hand,
  });
  const ats = person ? query.data : undefined;
  const blocked = ats?.issues.some((issue) => issue.severity === 'BLOCKING') ?? true;
  return (
    <Workspace
      wide
      aside={
        <>
          <Box title={t('ats.stop')}>
            <div className="grid gap-4 pt-1">
              <div>
                <p className="mb-1 text-label text-ink2">{t('column.employee')}</p>
                {person ? (
                  <p className="flex h-(--control) items-center justify-between gap-3 border-b border-ink font-semibold">
                    <bdi>{nameOf(person)}</bdi>
                    <button
                      type="button"
                      className="font-medium text-carbon underline underline-offset-3"
                      onClick={() => {
                        setPerson(null);
                        setTyped('');
                      }}
                    >
                      {t('action.edit')}
                    </button>
                  </p>
                ) : (
                  <div className="border-b-2 border-carbon">
                    <Lookup
                      fit
                      autoFocus
                      label={t('employee.search')}
                      placeholder={t('employee.search')}
                      typed={typed}
                      onType={setTyped}
                      items={people.data?.items}
                      loading={people.isFetching}
                      itemKey={(item) => item.id}
                      columns={[
                        {
                          key: 'name',
                          header: t('column.employee'),
                          width: '1fr',
                          cell: (item) => <bdi>{nameOf(item)}</bdi>,
                        },
                      ]}
                      empty={t('employee.none')}
                      onChoose={setPerson}
                    />
                  </div>
                )}
              </div>
              <DateField
                label={t('ats.lastWorkedOn')}
                value={lastWorkedOn}
                onChange={setLastWorkedOn}
              />
              <DateField
                label={t('ats.resumedOn')}
                optional
                value={resumedOn}
                onChange={setResumedOn}
              />
            </div>
          </Box>
          {ats && ats.issues.length > 0 && (
            <Box title={t('das.before')}>
              <CheckList
                checks={checksOf(ats.issues, (issue) =>
                  issue.code === 'employer_missing_field' ? (
                    <GoLink href="/payroll/rules">{t('employee.fill')}</GoLink>
                  ) : issue.code === 'missing_field' ? (
                    <GoLink href={`/payroll/employees/${ats.employee.id}/edit`}>
                      {t('employee.fill')}
                    </GoLink>
                  ) : null,
                )}
              />
            </Box>
          )}
        </>
      }
    >
      <Head current={`${HOME}/ats`} />
      <div className="flex-1 border-t border-ink bg-desk pt-3 pb-4">
        <div className="mx-auto min-h-[420px] max-w-[860px] bg-sheet px-8 py-7">
          {(query.error ?? produce.error) && (
            <ErrorNotice className="mb-4" error={query.error ?? produce.error} />
          )}
          <LoadingLine active={query.isFetching} />
          {!ats ? (
            <EmptyState title={t('ats.empty')}>{t('ats.emptyHint')}</EmptyState>
          ) : (
            <article>
              <header className="flex items-start justify-between gap-6 border-b-2 border-ink pb-3">
                <div>
                  <p className="text-[17px] font-semibold">
                    <bdi>{ats.employer.legalName}</bdi>
                  </p>
                  <p className="text-ink2">
                    {t('slip.employerNumber')}{' '}
                    <Figure>{ats.employer.cnasEmployerNumber ?? '—'}</Figure>
                  </p>
                </div>
                <div className="text-end">
                  <h2 className="text-[21px]">{t('ats.heading')}</h2>
                  <p className="text-ink2">{t('ats.headingShort')}</p>
                </div>
              </header>
              <dl className="grid gap-x-8 py-3 sm:grid-cols-2">
                {(
                  [
                    [
                      'column.employee',
                      <bdi key="v">
                        {nameOf({ ...ats.employee, lastNameAr: null, firstNameAr: null })}
                      </bdi>,
                    ],
                    [
                      'field.socialSecurityNo',
                      <Figure key="v">{ats.socialSecurityNo ?? '—'}</Figure>,
                    ],
                    [
                      'field.birthDate',
                      ats.birthDate ? <DateText key="v" value={ats.birthDate} /> : '—',
                    ],
                    ['field.hiredOn', <DateText key="v" value={ats.employee.hiredOn} />],
                    ['ats.lastWorkedOn', <DateText key="v" value={ats.lastWorkedOn} />],
                    [
                      'ats.resumedOn',
                      ats.resumedOn ? <DateText key="v" value={ats.resumedOn} /> : '—',
                    ],
                  ] as const
                ).map(([key, value]) => (
                  <div
                    key={key}
                    className="flex items-baseline justify-between gap-4 border-b border-rule2 py-1.5"
                  >
                    <dt className="text-ink2">{t(key)}</dt>
                    <dd className="font-medium">{value}</dd>
                  </div>
                ))}
              </dl>
              <table className="mt-2 w-full border-separate border-spacing-0">
                <thead>
                  <tr>
                    {(['ats.month', 'ats.days', 'ats.hours', 'ats.base', 'ats.share'] as const).map(
                      (key, index) => (
                        <th
                          key={key}
                          scope="col"
                          className={cx(
                            'border-y border-ink py-1.5 text-label font-medium text-ink2',
                            index === 0 ? 'text-start' : 'figure-cell',
                          )}
                        >
                          {t(key)}
                        </th>
                      ),
                    )}
                  </tr>
                </thead>
                <tbody>
                  {ats.months.map((item) => (
                    <tr key={item.period} className={cx(item.missing && 'text-ink3')}>
                      <td className="border-b border-rule2 py-1">
                        <span className="inline-block first-letter:uppercase">
                          {month(item.period)}
                        </span>
                      </td>
                      {item.missing ? (
                        <td colSpan={4} className="border-b border-rule2 text-end text-label">
                          {t('ats.noSlip')}
                        </td>
                      ) : (
                        <>
                          <td className="figure-cell border-b border-rule2">
                            <Quantity value={item.days} />
                          </td>
                          <td className="figure-cell border-b border-rule2">
                            <Quantity value={item.hours} />
                          </td>
                          <td className="figure-cell border-b border-rule2">
                            <Amount value={item.base} />
                          </td>
                          <td className="figure-cell border-b border-rule2">
                            <Amount value={item.employeeShare} />
                          </td>
                        </>
                      )}
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="font-semibold">
                    <td className="border-y border-ink py-1.5">{t('ats.total')}</td>
                    <td className="figure-cell border-y border-ink">
                      <Quantity value={ats.totals.days} />
                    </td>
                    <td className="figure-cell border-y border-ink">
                      <Quantity value={ats.totals.hours} />
                    </td>
                    <td className="figure-cell border-y border-ink">
                      <Amount value={ats.totals.base} />
                    </td>
                    <td className="figure-cell border-y border-ink">
                      <Amount value={ats.totals.employeeShare} />
                    </td>
                  </tr>
                </tfoot>
              </table>
            </article>
          )}
        </div>
      </div>
      {ats && !blocked && can(api.payrollDeclarations.exportAts) && (
        <PrimaryAction
          busy={produce.isPending || busy}
          onRun={() => {
            produce.mutate({ body: asked });
          }}
        >
          {t('ats.make')}
        </PrimaryAction>
      )}
    </Workspace>
  );
}
