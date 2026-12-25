import { api, type api as Api } from '@zaki/contracts';
import { formatAmount, parseDecimalInput } from '@zaki/i18n';
import {
  Amount,
  AmountField,
  Box,
  Button,
  buttonClass,
  CheckField,
  CheckList,
  cx,
  DateField,
  DateText,
  Dialog,
  ErrorNotice,
  Facts,
  Figure,
  Line,
  Link,
  LoadingLine,
  NetPanel,
  PageHead,
  Quantity,
  Rate,
  Section,
  SelectField,
  TextField,
  useFormCheck,
  useServerFieldErrors,
  useShortcuts,
  Workspace,
} from '@zaki/ui';
import { useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import { isPositive, isZero, share } from '../decimal.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import { ReasonDialog } from '../shared/reason-dialog.js';
import { blankContract, contractBody, ContractFields } from './employee-form.js';
import { ContractChip, useEmployeeName } from './employee-name.js';
import { useIssueText } from './frame.js';
import { RequestLeave } from './leave-dialog.js';
import { useT } from './messages.js';
import { lastDayOf, shiftMonth, thisMonth, today } from '../shared/calendar.js';

type Open = 'contract' | 'rubrique' | 'advance' | 'leave' | 'departure' | null;
const REFRESH = [api.employees.get, api.employees.list, api.payrollRuns.list] as const;

export function EmployeeFile({ id }: { id: string }) {
  const t = useT();
  const name = useNames();
  const nameOf = useEmployeeName();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const { fieldName } = useIssueText();
  const query = useApi(api.employees.get, { params: { id } });
  const [open, setOpen] = useState<Open>(null);
  const [ending, setEnding] = useState<Api.EmployeeRubrique | null>(null);
  const cancelAdvance = useAction(api.employees.cancelAdvance, { refresh: REFRESH });
  const person = query.data;
  const close = () => {
    setOpen(null);
  };
  const mayPay = can(api.employees.addContract);
  const mayEdit = can(api.employees.update);
  useShortcuts([
    ...(mayEdit
      ? [
          {
            combo: 'F6',
            label: t('employee.edit'),
            run: () => {
              navigate(`/payroll/employees/${id}/edit`);
            },
          },
        ]
      : []),
    {
      combo: 'Escape',
      label: t('employee.back'),
      run: () => {
        navigate('/payroll/employees');
      },
    },
  ]);
  if (!person) {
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
  const present = person.leftOn === null;
  const add = (kind: Exclude<Open, null>, label: string) => (
    <Button
      onClick={() => {
        setOpen(kind);
      }}
    >
      {label}
    </Button>
  );
  const day = today();
  const rubriques = person.rubriques.filter(({ validTo }) => validTo === null || validTo >= day);
  const advances = person.advances.filter(({ cancelledAt }) => cancelledAt === null);
  const balance = person.leaveBalance;

  return (
    <Workspace
      aside={
        <>
          {person.missing.length > 0 && (
            <Box
              title={t('employee.missing')}
              action={
                mayEdit && (
                  <Link
                    href={`/payroll/employees/${id}/edit`}
                    className="font-medium text-carbon underline underline-offset-3"
                  >
                    {t('employee.fill')}
                  </Link>
                )
              }
            >
              <CheckList
                checks={person.missing.map((field) => ({
                  key: field,
                  tone: 'warn',
                  toneLabel: t('check.warning'),
                  text: fieldName(field),
                }))}
              />
            </Box>
          )}
          {balance && (
            <Box
              title={t('leave.balance')}
              action={
                present &&
                can(api.leaves.request) && (
                  <button
                    type="button"
                    className="font-medium text-carbon underline underline-offset-3"
                    onClick={() => {
                      setOpen('leave');
                    }}
                  >
                    {t('leave.requestShort')}
                  </button>
                )
              }
            >
              <p className="text-[27px] leading-tight font-semibold">
                <Quantity value={balance.left} />{' '}
                <span className="text-[15px] font-normal text-ink2">{t('unit.days')}</span>
              </p>
              <div aria-hidden className="my-2 flex h-2 bg-rule2">
                <span
                  className="bg-carbon"
                  style={{ inlineSize: `${Math.min(100, share(balance.taken, balance.earned))}%` }}
                />
              </div>
              <Line label={t('leave.earned')}>
                <Quantity value={balance.earned} />
              </Line>
              <Line label={t('leave.taken')}>
                <Quantity value={balance.taken} />
              </Line>
              <p className="mt-1 text-label text-ink2">
                {t('leave.period')} <DateText value={balance.from} /> –{' '}
                <DateText value={balance.to} />
              </p>
            </Box>
          )}
          <Box title={t('employee.identity')}>
            <Facts
              items={[
                { label: t('field.code'), value: <Figure>{person.code}</Figure> },
                { label: t('field.hiredOn'), value: <DateText value={person.hiredOn} /> },
                {
                  label: t('field.socialSecurityNo'),
                  value: <Figure>{person.socialSecurityNo ?? '—'}</Figure>,
                },
                { label: t('field.contributionFund'), value: t(`fund.${person.contributionFund}`) },
                ...(person.irgReducedRegime
                  ? [{ label: 'IRG', value: t('field.irgReducedRegime') }]
                  : []),
                { label: t('field.phone'), value: <Figure>{person.phone ?? '—'}</Figure> },
                {
                  label: t('field.biometricId'),
                  value: <Figure>{person.biometricId ?? '—'}</Figure>,
                },
                ...(person.rib || person.ccpAccount
                  ? [
                      {
                        label: person.rib ? t('field.rib') : t('field.ccpAccount'),
                        value: <Figure>{person.rib ?? person.ccpAccount}</Figure>,
                      },
                    ]
                  : []),
              ]}
            />
          </Box>
          {person.baseSalary && (
            <NetPanel label={t('field.baseSalary')} below={t('employee.perMonth')}>
              {formatAmount(person.baseSalary)}
            </NetPanel>
          )}
        </>
      }
    >
      <div className="px-6 pt-5 pb-8">
        <PageHead
          title={<bdi>{nameOf(person)}</bdi>}
          below={
            <>
              {person.jobTitle && (
                <span className="me-2 text-[15px] text-ink2">
                  <bdi>{person.jobTitle}</bdi>
                </span>
              )}
              <ContractChip person={person} />
            </>
          }
          action={
            <div className="flex flex-wrap gap-3">
              {present && can(api.employees.leave) && (
                <Button
                  variant="quiet"
                  onClick={() => {
                    setOpen('departure');
                  }}
                >
                  {t('departure.record')}
                </Button>
              )}
              {mayEdit && (
                <Link href={`/payroll/employees/${id}/edit`} className={buttonClass()}>
                  {t('employee.edit')}
                </Link>
              )}
            </div>
          }
        />
        {person.leaveReason && (
          <p className="mt-3 text-ink2">
            {t('departure.why')} <bdi>{person.leaveReason}</bdi>
          </p>
        )}
        {cancelAdvance.error && <ErrorNotice className="mt-4" error={cancelAdvance.error} />}

        <Section
          className="mt-7"
          title={t('employee.contracts')}
          action={present && mayPay && add('contract', t('contract.new'))}
        >
          <Rows
            empty={t('issue.no_contract')}
            rows={person.contracts.map((contract) => {
              const current =
                contract.startsOn <= day && (contract.endsOn === null || contract.endsOn >= day);
              return {
                key: contract.id,
                faded: !current,
                title: (
                  <>
                    {t(`contractName.${contract.type}`)}
                    {contract.classification && (
                      <span className="ms-2 font-normal text-ink2">
                        <bdi>{contract.classification}</bdi>
                      </span>
                    )}
                  </>
                ),
                note: (
                  <>
                    <DateText value={contract.startsOn} /> –{' '}
                    {contract.endsOn ? (
                      <DateText value={contract.endsOn} />
                    ) : (
                      t('contract.openEnded')
                    )}
                    {' · '}
                    <Quantity value={contract.monthlyHours} /> {t('contract.hours')}
                    {contract.trialEndsOn && contract.trialEndsOn >= day && (
                      <>
                        {' · '}
                        {t('contract.trial')} <DateText value={contract.trialEndsOn} />
                      </>
                    )}
                  </>
                ),
                figure: contract.baseSalary && <Amount value={contract.baseSalary} />,
              };
            })}
          />
        </Section>

        <Section
          title={t('employee.rubriques')}
          hint={t('employee.rubriquesHint')}
          action={present && mayPay && add('rubrique', t('assign.new'))}
        >
          <Rows
            empty={t('employee.noRubriques')}
            rows={rubriques.map((item) => ({
              key: item.id,
              title: (
                <>
                  <span className="me-2 text-ink3">
                    <Figure>{item.code}</Figure>
                  </span>
                  <bdi>{name(item.labelFr, item.labelAr)}</bdi>
                </>
              ),
              note: item.validTo ? (
                <>
                  <DateText value={item.validFrom} /> – <DateText value={item.validTo} />
                </>
              ) : (
                <>
                  {t('assign.since')} <DateText value={item.validFrom} />
                </>
              ),
              figure: (
                <>
                  {item.units && (
                    <>
                      <Quantity value={item.units} />
                      {item.value && ' × '}
                    </>
                  )}
                  {item.value && <Amount value={item.value} />}
                  {item.rate && (
                    <span className={cx(Boolean(item.value) && 'ms-2')}>
                      <Rate value={item.rate} />
                    </span>
                  )}
                  {!item.units && !item.value && !item.rate && (
                    <span className="font-sans text-[14px] text-ink2">{t('assign.byDefault')}</span>
                  )}
                </>
              ),
              action: mayPay && item.validTo === null && (
                <TextButton
                  onClick={() => {
                    setEnding(item);
                  }}
                >
                  {t('assign.end')}
                </TextButton>
              ),
            }))}
          />
        </Section>

        <Section
          title={t('employee.advances')}
          action={present && mayPay && add('advance', t('advance.new'))}
        >
          <Rows
            empty={t('employee.noAdvances')}
            rows={advances.map((advance) => ({
              key: advance.id,
              faded: isZero(advance.remaining),
              title: (
                <>
                  <DateText value={advance.grantedOn} />
                  {advance.note && (
                    <span className="ms-2 font-normal text-ink2">
                      <bdi>{advance.note}</bdi>
                    </span>
                  )}
                </>
              ),
              note: isZero(advance.remaining) ? (
                t('advance.done')
              ) : (
                <>
                  {t('advance.instalments', { count: advance.instalments })}
                  {' · '}
                  {t('advance.remaining')} <Amount value={advance.remaining} />
                </>
              ),
              figure: <Amount value={advance.amount} />,
              action: mayPay && !isPositive(advance.recovered) && (
                <TextButton
                  onClick={() => {
                    cancelAdvance.mutate({ params: { id, advanceId: advance.id } });
                  }}
                >
                  {t('advance.cancel')}
                </TextButton>
              ),
            }))}
          />
        </Section>
      </div>
      {open === 'contract' && <NewContract person={person} onClose={close} />}
      {open === 'rubrique' && <AssignRubrique person={person} onClose={close} />}
      {open === 'advance' && <GrantAdvance person={person} onClose={close} />}
      {open === 'leave' && <RequestLeave employeeId={id} onClose={close} />}
      {open === 'departure' && <Departure person={person} onClose={close} />}
      {ending && (
        <EndRubrique
          person={person}
          item={ending}
          onClose={() => {
            setEnding(null);
          }}
        />
      )}
    </Workspace>
  );
}

const TextButton = ({ onClick, children }: { onClick: () => void; children: ReactNode }) => (
  <button
    type="button"
    className="font-medium text-carbon underline underline-offset-3"
    onClick={onClick}
  >
    {children}
  </button>
);

/** Two lines of words, a figure and at most one action. */
function Rows({
  rows,
  empty,
}: {
  rows: readonly {
    key: string;
    title: ReactNode;
    note?: ReactNode;
    figure?: ReactNode;
    action?: ReactNode;
    faded?: boolean;
  }[];
  empty: string;
}) {
  if (rows.length === 0) return <p className="py-3 text-ink2">{empty}</p>;
  return (
    <ul>
      {rows.map((row) => (
        <li
          key={row.key}
          className={cx(
            'grid grid-cols-[1fr_auto_auto] items-center gap-x-6 border-b border-rule2 py-2.5',
            row.faded && 'text-ink2',
          )}
        >
          <div className="min-w-0">
            <p className="truncate font-semibold">{row.title}</p>
            {row.note != null && <p className="text-label text-ink2">{row.note}</p>}
          </div>
          <div className="figure text-[17px]">{row.figure}</div>
          <div className="min-w-[72px] text-end">{row.action}</div>
        </li>
      ))}
    </ul>
  );
}

interface DialogProps {
  person: Api.Employee;
  onClose: () => void;
}

function Footer({ busy, submit, onClose }: { busy: boolean; submit: string; onClose: () => void }) {
  const t = useT();
  return (
    <>
      <Button onClick={onClose}>{t('action.cancel')}</Button>
      <Button type="submit" variant="primary" busy={busy}>
        {submit}
      </Button>
    </>
  );
}

function NewContract({ person, onClose }: DialogProps) {
  const t = useT();
  const last = person.contracts.find((item) => item.endsOn === null) ?? person.contracts[0];
  const [draft, setDraft] = useState(() => ({
    ...blankContract(`${shiftMonth(thisMonth(), 1)}-01`),
    ...(last
      ? {
          type: last.type,
          baseSalary: last.baseSalary ? formatAmount(last.baseSalary) : '',
          classification: last.classification ?? '',
        }
      : {}),
  }));
  const form = useFormCheck(api.employees.addContract.body, contractBody(draft));
  const add = useAction(api.employees.addContract, { refresh: REFRESH, onDone: onClose });
  return (
    <Dialog
      wide
      title={t('contract.new')}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) add.mutate({ params: { id: person.id }, body });
      }}
      footer={<Footer busy={add.isPending} submit={t('contract.add')} onClose={onClose} />}
    >
      {add.error && <ErrorNotice error={add.error} />}
      <p className="text-ink2">{t('contract.newHint')}</p>
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <ContractFields
          draft={draft}
          errors={{ ...useServerFieldErrors(add.error), ...form.errors }}
          onChange={(change) => {
            setDraft({ ...draft, ...change });
          }}
        />
      </div>
    </Dialog>
  );
}

function AssignRubrique({ person, onClose }: DialogProps) {
  const t = useT();
  const name = useNames();
  const list = useApi(api.rubriques.list, {});
  const choices = (list.data?.items ?? []).filter((item) => !item.archivedAt && !item.appliesToAll);
  const [payItemId, setPayItemId] = useState('');
  const chosen = choices.find((item) => item.id === payItemId);
  const [value, setValue] = useState('');
  const [rate, setRate] = useState('');
  const [units, setUnits] = useState('');
  const [month, setMonth] = useState(`${thisMonth()}-01`);
  const [once, setOnce] = useState(false);
  const decimal = (typed: string) => (typed.trim() ? (parseDecimalInput(typed) ?? typed) : null);
  const reads = (variable: string) => chosen?.formula?.includes(variable) ?? false;
  const wants = {
    value: chosen?.method === 'FIXED' || chosen?.method === 'UNITS_TIMES_RATE' || reads('VALEUR'),
    rate: chosen?.method === 'RATE_OF_BASE' || (chosen?.rate ?? null) !== null || reads('TAUX'),
    units:
      chosen?.irgRule === 'BACK_PAY' ||
      reads('QUANTITE') ||
      (chosen?.method === 'UNITS_TIMES_RATE' && !chosen.formula),
  };
  const form = useFormCheck(api.employees.assignRubrique.body, {
    payItemId,
    ...(wants.value ? { value: decimal(value) } : {}),
    ...(wants.rate ? { rate: decimal(rate) } : {}),
    ...(wants.units ? { units: decimal(units) } : {}),
    validFrom: month,
    validTo: once && /^\d{4}-\d{2}-/.test(month) ? lastDayOf(month.slice(0, 7)) : null,
  });
  const assign = useAction(api.employees.assignRubrique, { refresh: REFRESH, onDone: onClose });
  const errors = { ...useServerFieldErrors(assign.error), ...form.errors };
  const usual = (typed: string | null | undefined) =>
    typed ? t('assign.usual', { value: formatAmount(typed) }) : undefined;
  return (
    <Dialog
      title={t('assign.new')}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) assign.mutate({ params: { id: person.id }, body });
      }}
      footer={<Footer busy={assign.isPending} submit={t('assign.add')} onClose={onClose} />}
    >
      {(assign.error ?? list.error) && <ErrorNotice error={assign.error ?? list.error} />}
      <SelectField
        label={t('column.rubrique')}
        value={payItemId}
        placeholder={t('field.choose')}
        error={errors.payItemId}
        options={choices.map((item) => ({
          value: item.id,
          label: `${item.code}  ${name(item.labelFr, item.labelAr)}`,
        }))}
        onChange={(next) => {
          setPayItemId(next);
          // Arrears and one-off bonuses are paid once, unless told otherwise.
          const rule = choices.find((item) => item.id === next)?.irgRule;
          setOnce(rule === 'OCCASIONAL' || rule === 'BACK_PAY');
        }}
      />
      {chosen && (
        <div className="grid items-start gap-4 sm:grid-cols-2">
          {wants.value && (
            <AmountField
              label={t(chosen.method === 'UNITS_TIMES_RATE' ? 'assign.unitPrice' : 'assign.amount')}
              value={value}
              hint={usual(chosen.value)}
              error={errors.value}
              onChange={setValue}
            />
          )}
          {wants.rate && (
            <AmountField
              label={t('assign.rate')}
              value={rate}
              hint={usual(chosen.rate)}
              error={errors.rate}
              onChange={setRate}
            />
          )}
          {wants.units && (
            <AmountField
              label={t(chosen.irgRule === 'BACK_PAY' ? 'assign.months' : 'assign.units')}
              value={units}
              error={errors.units}
              onChange={setUnits}
            />
          )}
        </div>
      )}
      <DateField
        label={t('assign.from')}
        value={month}
        error={errors.validFrom}
        onChange={setMonth}
      />
      <CheckField
        label={t('assign.once')}
        hint={t('assign.onceHint')}
        checked={once}
        onChange={setOnce}
      />
    </Dialog>
  );
}

function EndRubrique({ person, item, onClose }: DialogProps & { item: Api.EmployeeRubrique }) {
  const t = useT();
  const name = useNames();
  const [validTo, setValidTo] = useState(lastDayOf(thisMonth()));
  const [never, setNever] = useState(false);
  const form = useFormCheck(api.employees.endRubrique.body, { validTo: never ? null : validTo });
  const end = useAction(api.employees.endRubrique, { refresh: REFRESH, onDone: onClose });
  const errors = { ...useServerFieldErrors(end.error), ...form.errors };
  return (
    <Dialog
      title={
        <>
          {t('assign.end')}: <bdi>{name(item.labelFr, item.labelAr)}</bdi>
        </>
      }
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) end.mutate({ params: { id: person.id, rubriqueId: item.id }, body });
      }}
      footer={<Footer busy={end.isPending} submit={t('assign.end')} onClose={onClose} />}
    >
      {end.error && <ErrorNotice error={end.error} />}
      <DateField
        label={t('assign.lastDay')}
        disabled={never}
        value={validTo}
        error={errors.validTo}
        onChange={setValidTo}
      />
      <CheckField
        label={t('assign.never')}
        hint={t('assign.neverHint')}
        checked={never}
        onChange={setNever}
      />
    </Dialog>
  );
}

function GrantAdvance({ person, onClose }: DialogProps) {
  const t = useT();
  const [amount, setAmount] = useState('');
  const [instalments, setInstalments] = useState('1');
  const [grantedOn, setGrantedOn] = useState(today());
  const [note, setNote] = useState('');
  const form = useFormCheck(api.employees.grantAdvance.body, {
    grantedOn,
    amount: parseDecimalInput(amount) ?? amount,
    instalments: /^\d{1,2}$/.test(instalments) ? Number(instalments) : 0,
    note: note.trim() || null,
  });
  const grant = useAction(api.employees.grantAdvance, { refresh: REFRESH, onDone: onClose });
  const errors = { ...useServerFieldErrors(grant.error), ...form.errors };
  return (
    <Dialog
      title={t('advance.new')}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body) grant.mutate({ params: { id: person.id }, body });
      }}
      footer={<Footer busy={grant.isPending} submit={t('advance.grant')} onClose={onClose} />}
    >
      {grant.error && <ErrorNotice error={grant.error} />}
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <AmountField
          label={t('assign.amount')}
          autoFocus
          value={amount}
          error={errors.amount}
          onChange={setAmount}
        />
        <TextField
          label={t('advance.over')}
          code
          inputMode="numeric"
          value={instalments}
          error={errors.instalments}
          onChange={(event) => {
            setInstalments(event.target.value.replace(/\D/g, '').slice(0, 2));
          }}
        />
        <DateField
          label={t('advance.grantedOn')}
          value={grantedOn}
          error={errors.grantedOn}
          onChange={setGrantedOn}
        />
        <TextField
          label={t('field.note')}
          optional
          value={note}
          error={errors.note}
          onChange={(event) => {
            setNote(event.target.value);
          }}
        />
      </div>
      <p className="text-ink2">{t('advance.hint')}</p>
    </Dialog>
  );
}

function Departure({ person, onClose }: DialogProps) {
  const t = useT();
  const [leftOn, setLeftOn] = useState(today());
  const leave = useAction(api.employees.leave, {
    refresh: [...REFRESH, api.attendance.month],
    onDone: onClose,
  });
  const errors = useServerFieldErrors(leave.error);
  return (
    <ReasonDialog
      danger
      title={t('departure.record')}
      confirm={t('departure.confirm')}
      error={leave.error}
      busy={leave.isPending}
      onClose={onClose}
      onConfirm={(reason) => {
        leave.mutate({
          params: { id: person.id },
          body: { leftOn, reason, version: person.version },
        });
      }}
    >
      <DateField
        label={t('departure.lastDay')}
        value={leftOn}
        error={errors.leftOn}
        onChange={setLeftOn}
      />
      <p className="text-ink2">{t('departure.hint')}</p>
    </ReasonDialog>
  );
}
