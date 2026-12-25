import { api, type api as Api } from '@zaki/contracts';
import { formatAmount } from '@zaki/i18n';
import {
  Amount,
  Box,
  Button,
  cx,
  DateText,
  Dialog,
  ErrorNotice,
  Figure,
  Line,
  LoadingLine,
  NetPanel,
  Quantity,
  Rate,
  useLocale,
  useShortcuts,
  Workspace,
} from '@zaki/ui';
import { useQueryClient } from '@tanstack/react-query';
import { keyOf } from '@zaki/ui/data';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useLocation } from 'wouter';
import { call, useApi } from '../api.js';
import { isZero, round, subtract } from '../decimal.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { Stepper, useArrows } from '../shared/months.js';
import { useT } from './messages.js';
import { useCalendar } from '../shared/calendar.js';
import './print.css';

export const slipHref = (id: string) => `/payroll/payslips/${id}`;

/** One payslip on the desk, between those of the same month. */
export function PayslipDesk({ id }: { id: string }) {
  const t = useT();
  const name = useNames();
  const [, navigate] = useLocation();
  const { month } = useCalendar();
  const query = useApi(api.payslips.get, { params: { id } });
  const slip = query.data;
  const run = useApi(
    api.payrollRuns.get,
    { params: { id: slip?.runId ?? '' } },
    { enabled: slip !== undefined },
  );
  const siblings = run.data?.payslips ?? [];
  const place = siblings.findIndex((item) => item.id === id);
  const step = (by: 1 | -1) => {
    const other = siblings[place + by];
    if (other) navigate(slipHref(other.id), { replace: true });
  };
  const arrows = useArrows();
  useShortcuts([
    ...(place > 0
      ? [
          {
            combo: arrows.before,
            label: t('slip.before'),
            run: () => {
              step(-1);
            },
          },
        ]
      : []),
    ...(place >= 0 && place < siblings.length - 1
      ? [
          {
            combo: arrows.after,
            label: t('slip.after'),
            run: () => {
              step(1);
            },
          },
        ]
      : []),
    {
      combo: 'Escape',
      label: t('slip.back'),
      run: () => {
        navigate(slip ? `/payroll/payslips/${slip.period}` : '/payroll/payslips');
      },
    },
  ]);

  if (!slip) {
    return (
      <div className="flex-1 bg-sheet p-5">
        {query.error ? (
          <ErrorNotice error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <LoadingLine active />
        )}
      </div>
    );
  }
  return (
    <Workspace
      aside={
        <>
          <Box
            title={
              <span className="block first-letter:uppercase">
                <bdi>{name(slip.employee.name, slip.employee.nameAr)}</bdi>
              </span>
            }
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-ink2 first-letter:uppercase">{month(slip.period)}</span>
              {place >= 0 && (
                <Stepper
                  label={
                    <Figure>
                      {place + 1} / {siblings.length}
                    </Figure>
                  }
                  before={t('slip.before')}
                  after={t('slip.after')}
                  canGoBack={place > 0}
                  canGoOn={place < siblings.length - 1}
                  onStep={step}
                />
              )}
            </div>
          </Box>
          <TaxStory slip={slip} />
          <Box title={t('slip.year')}>
            <Line label={t('column.gross')}>
              <Amount value={slip.yearToDate.gross} />
            </Line>
            <Line label="IRG">
              <Amount value={slip.yearToDate.irg} />
            </Line>
            <Line label={t('column.net')}>
              <Amount value={slip.yearToDate.net} />
            </Line>
          </Box>
          <NetPanel label={t('slip.net')} below={t('slip.dinars')}>
            {formatAmount(slip.net)}
          </NetPanel>
        </>
      }
    >
      <div className="flex-1 overflow-x-auto bg-desk pb-4">
        <div className="mx-auto w-full max-w-[900px] min-w-[700px] bg-sheet px-8 py-7">
          <PayslipPaper slip={slip} />
        </div>
      </div>
      <PrintRoot>
        <PayslipPaper slip={slip} />
      </PrintRoot>
      <PrimaryAction
        onRun={() => {
          window.print();
        }}
      >
        {t('print.one')}
      </PrimaryAction>
    </Workspace>
  );
}

const PrintRoot = ({ children }: { children: ReactNode }) =>
  createPortal(<div className="payslip-print">{children}</div>, document.body);

/** Fetched a few at a time, then printed in one go, a page each. */
export function PrintAll({ run, onClose }: { run: Api.PayrollRun; onClose: () => void }) {
  const t = useT();
  const client = useQueryClient();
  const [slips, setSlips] = useState<readonly Api.Payslip[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [attempt, setAttempt] = useState(0);
  const ids = useRef(run.payslips.map((slip) => slip.id));
  const done = slips.length === ids.current.length;
  useEffect(() => {
    let wanted = true;
    void (async () => {
      const all: Api.Payslip[] = [];
      try {
        for (let from = 0; from < ids.current.length && wanted; from += 6) {
          const part = await Promise.all(
            ids.current.slice(from, from + 6).map((id) =>
              client.fetchQuery({
                queryKey: keyOf(api.payslips.get, { params: { id } }),
                queryFn: () => call(api.payslips.get, { params: { id } }),
              }),
            ),
          );
          all.push(...part);
          if (wanted) setSlips([...all]);
        }
      } catch (caught) {
        if (wanted) setError(caught);
      }
    })();
    return () => {
      wanted = false;
    };
  }, [attempt, client]);
  return (
    <Dialog
      title={t('print.title')}
      onClose={onClose}
      onSubmit={() => {
        if (done) window.print();
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.close')}</Button>
          <Button type="submit" variant="primary" disabled={!done}>
            {t('print.one')}
          </Button>
        </>
      }
    >
      {error != null && (
        <ErrorNotice
          error={error}
          onRetry={() => {
            setError(null);
            setAttempt(attempt + 1);
          }}
        />
      )}
      <LoadingLine active={!done && error === null} />
      <p>{t('print.ready', { done: slips.length, count: ids.current.length })}</p>
      <p className="text-ink2">{t('print.hint')}</p>
      {done && (
        <PrintRoot>
          {slips.map((slip) => (
            <PayslipPaper key={slip.id} slip={slip} />
          ))}
        </PrintRoot>
      )}
    </Dialog>
  );
}

/** How the tax was found, step by step, so that nobody has to take it on trust. */
function TaxStory({ slip }: { slip: Api.Payslip }) {
  const t = useT();
  const { tax } = slip;
  if (slip.isCorrection) return null;
  // The low-pay formula lowers what the slices and the reduction gave.
  const reduced = subtract(tax.slices, tax.abatement);
  return (
    <Box title={t('tax.title')}>
      <Line label={t('tax.base')} note={t('tax.baseNote')}>
        <Amount value={tax.monthlyBase} />
      </Line>
      <Line label={t('tax.slices')}>
        <Amount value={round(tax.slices, 2)} />
      </Line>
      <Line label={t('tax.abatement')}>
        <Figure>
          {!isZero(tax.abatement) && '−'}
          {formatAmount(tax.abatement)}
        </Figure>
      </Line>
      {tax.smoothed && (
        <Line label={t('tax.smoothed')}>
          <Figure>−{formatAmount(subtract(reduced, tax.monthly))}</Figure>
        </Line>
      )}
      {!isZero(tax.occasional) && (
        <Line label={t('tax.occasional')}>
          <Amount value={tax.occasional} />
        </Line>
      )}
      {!isZero(tax.backPay) && (
        <Line label={t('tax.backPay')}>
          <Amount value={tax.backPay} />
        </Line>
      )}
      <Line strong ruled label={t('tax.total')}>
        <Amount value={slip.irg} />
      </Line>
      <p className="mt-1.5 text-label text-ink2">
        {t('tax.ruleset')}{' '}
        <Figure>
          {slip.ruleset.code} v{slip.ruleset.version}
        </Figure>
      </p>
    </Box>
  );
}

const TH = 'border-y border-ink px-2 py-1.5 text-label font-medium text-ink2 first:ps-0 last:pe-0';
const TD = 'border-b border-rule2 px-2 py-[5px] align-baseline first:ps-0 last:pe-0';

/** The payslip as the employee receives it. Labels in both languages, as on Algerian forms. */
export function PayslipPaper({ slip }: { slip: Api.Payslip }) {
  const t = useT();
  const name = useNames();
  const { locale } = useLocale();
  const { month } = useCalendar();
  const { employer, employee } = slip;
  const draft = slip.status !== 'VALIDATED';
  const printed = slip.lines.filter((line) => line.kind !== 'INFORMATION');
  const notes = slip.lines.filter((line) => line.kind === 'INFORMATION');
  const cell = (line: Api.PayslipLine, kind: Api.PayslipLine['kind']) =>
    line.kind === kind ? <Amount value={line.amount} /> : null;
  const facts: [string, ReactNode][] = [
    [t('field.code'), <Figure key="v">{employee.code}</Figure>],
    [t('field.jobTitle'), <bdi key="v">{employee.jobTitle ?? '—'}</bdi>],
    [t('field.socialSecurityNo'), <Figure key="v">{employee.socialSecurityNo ?? '—'}</Figure>],
    [t('field.hiredOn'), <DateText key="v" value={employee.hiredOn} />],
    ...(employee.department
      ? ([[t('field.department'), <bdi key="v">{employee.department}</bdi>]] as [
          string,
          ReactNode,
        ][])
      : []),
    ...(employee.classification
      ? ([[t('field.classification'), <bdi key="v">{employee.classification}</bdi>]] as [
          string,
          ReactNode,
        ][])
      : []),
    [
      t('field.maritalStatus'),
      <span key="v">
        {employee.maritalStatus ? t(`marital.${employee.maritalStatus}`) : '—'}
        {employee.dependentChildren > 0 && (
          <>
            {t('list.comma')}
            {t('slip.children', { count: employee.dependentChildren })}
          </>
        )}
      </span>,
    ],
    [
      t('slip.account'),
      <span key="v">
        {employee.bankName && <bdi>{employee.bankName}</bdi>}{' '}
        <Figure>{employee.account ?? t('slip.byHand')}</Figure>
      </span>,
    ],
  ];
  return (
    <article className="relative text-[13px]">
      <header className="flex items-start justify-between gap-8 border-b-2 border-ink pb-3">
        <div className="min-w-0">
          <p className="text-[17px] font-semibold">
            <bdi>{name(employer.legalName, employer.legalNameAr)}</bdi>
          </p>
          <p className="text-ink2">
            <bdi>{employer.address}</bdi>
          </p>
          <p className="mt-1 text-ink2">
            NIF <Figure className="text-ink">{employer.nif}</Figure>
            {employer.cnasEmployerNumber && (
              <span className="ms-4">
                {t('slip.employerNumber')}{' '}
                <Figure className="text-ink">{employer.cnasEmployerNumber}</Figure>
              </span>
            )}
          </p>
        </div>
        <div className="shrink-0 text-end">
          <h2 className="text-[23px]">
            {t(slip.isCorrection ? 'slip.correction' : 'slip.heading')}
          </h2>
          <p className="text-ink2" lang={locale === 'ar' ? 'fr' : 'ar'}>
            <bdi>{locale === 'ar' ? 'Bulletin de paie' : 'كشف الأجر'}</bdi>
          </p>
          <p className="mt-0.5 text-[15px] font-semibold first-letter:uppercase">
            {month(slip.period)}
          </p>
        </div>
      </header>

      {draft && (
        <p className="mt-3 bg-warn-wash px-2.5 py-1.5 font-medium text-warn">{t('slip.draft')}</p>
      )}

      <section className="py-3.5">
        <div className="flex items-end justify-between gap-8">
          <div className="min-w-0">
            <p className="text-label text-ink2">{t('column.employee')}</p>
            <p className="text-[19px] leading-tight font-semibold">
              <bdi>{name(employee.name, employee.nameAr)}</bdi>
            </p>
          </div>
          <dl className="flex shrink-0 gap-6 text-end">
            {(
              [
                ['slip.days', slip.workedDays],
                ['slip.hours', slip.workedHours],
                ['slip.absence', slip.absenceHours],
              ] as const
            ).map(([key, value]) => (
              <div key={key}>
                <dt className="text-label text-ink2">{t(key)}</dt>
                <dd className="text-[17px] font-semibold">
                  <Quantity value={value} />
                </dd>
              </div>
            ))}
          </dl>
        </div>
        <dl className="mt-3 grid grid-cols-2 gap-x-8 border-t border-rule2">
          {facts.map(([label, value]) => (
            <div
              key={label}
              className="flex items-baseline justify-between gap-3 border-b border-rule2 py-[3px]"
            >
              <dt className="shrink-0 text-ink2">{label}</dt>
              <dd className="min-w-0 truncate font-medium">{value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <table className="w-full border-separate border-spacing-0">
        <thead>
          <tr>
            <th scope="col" className={cx(TH, 'text-start')}>
              {t('column.rubrique')}
            </th>
            {(
              ['line.base', 'line.rate', 'line.earning', 'line.deduction', 'line.employer'] as const
            ).map((key) => (
              <th key={key} scope="col" className={cx(TH, 'figure-cell')}>
                {t(key)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {printed.map((line, index) => (
            <tr key={`${line.code}-${index}`}>
              <td className={TD}>
                <span className="me-2 inline-block w-[74px] truncate align-bottom text-ink3">
                  <Figure>{/^\d/.test(line.code) ? line.code : ''}</Figure>
                </span>
                <bdi>{name(line.label, line.labelAr)}</bdi>
              </td>
              <td className={cx(TD, 'figure-cell')}>
                {line.units !== null ? (
                  <Figure>
                    {/* Units times price reads as it is computed. */}
                    <Quantity value={line.units} />
                    {line.base !== null && (
                      <>
                        {' × '}
                        <Quantity value={line.base} />
                      </>
                    )}
                  </Figure>
                ) : (
                  line.base !== null && <Amount value={line.base} />
                )}
              </td>
              <td className={cx(TD, 'figure-cell')}>
                {line.rate !== null && <Rate value={line.rate} />}
              </td>
              <td className={cx(TD, 'figure-cell')}>{cell(line, 'EARNING')}</td>
              <td className={cx(TD, 'figure-cell')}>{cell(line, 'DEDUCTION')}</td>
              <td className={cx(TD, 'figure-cell text-ink2')}>{cell(line, 'EMPLOYER_CHARGE')}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="font-semibold">
            <td className="border-y border-ink py-2" colSpan={3}>
              {t('slip.totals')}
            </td>
            <td className="figure-cell border-y border-ink px-2 py-2">
              <Amount value={slip.gross} />
            </td>
            <td className="figure-cell border-y border-ink px-2 py-2">
              <Amount value={subtract(slip.gross, slip.net)} />
            </td>
            <td className="figure-cell border-y border-ink py-2 ps-2 text-ink2">
              <Amount value={slip.employerContributions} />
            </td>
          </tr>
        </tfoot>
      </table>

      <div className="mt-4 grid grid-cols-[1fr_auto] items-stretch gap-6">
        <dl className="flex flex-wrap content-start gap-x-8 gap-y-2">
          {(
            [
              ['slip.contributionBase', slip.contributionBase],
              ['slip.irgBase', slip.irgBase],
              ['slip.yearGross', slip.yearToDate.gross],
              ['slip.yearIrg', slip.yearToDate.irg],
            ] as const
          ).map(([key, value]) => (
            <div key={key}>
              <dt className="text-label text-ink2">{t(key)}</dt>
              <dd className="text-[15px] font-semibold">
                <Amount value={value} />
              </dd>
            </div>
          ))}
          {slip.leaveBalance && (
            <div>
              <dt className="text-label text-ink2">{t('slip.leave')}</dt>
              <dd className="text-[15px] font-semibold">
                <Quantity value={slip.leaveBalance.left} /> {t('unit.days')}
              </dd>
            </div>
          )}
        </dl>
        <div className="min-w-[230px] border-2 border-ink px-4 py-2.5">
          <p className="text-label text-ink2">{t('slip.net')}</p>
          <p className="text-[29px] leading-tight font-semibold">
            <Amount value={slip.net} unit />
          </p>
        </div>
      </div>
      {slip.netInWordsFr && (
        <p className="mt-3 text-ink2">
          {t('slip.words')}{' '}
          <span lang="fr" dir="ltr" className="font-medium text-ink">
            {slip.netInWordsFr}
          </span>
        </p>
      )}
      {notes.map((line) => (
        <p key={line.code} className="mt-1 text-ink2">
          <bdi>{name(line.label, line.labelAr)}</bdi> : <Amount value={line.amount} />
        </p>
      ))}
      <footer className="mt-5 flex items-end justify-between gap-8 border-t border-rule pt-2 text-label text-ink2">
        <p className="max-w-[52ch]">
          {t('slip.keep')}
          {slip.recordHash && (
            <>
              {' '}
              {t('slip.seal')} <Figure>{slip.recordHash.slice(0, 16)}</Figure>.
            </>
          )}
        </p>
        <p className="h-[58px] w-[200px] shrink-0 border-t border-ink3 pt-1 text-center">
          {t('slip.signature')}
        </p>
      </footer>
    </article>
  );
}
