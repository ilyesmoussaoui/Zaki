import { api, type api as Api } from '@zaki/contracts';
import { parseDecimalInput } from '@zaki/i18n';
import {
  AmountField,
  Button,
  CheckField,
  DateField,
  ErrorNotice,
  LoadingLine,
  omit,
  Section,
  Segmented,
  SelectField,
  TextField,
  useFormCheck,
  useServerFieldErrors,
  useShortcuts,
} from '@zaki/ui';
import { useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import { today } from '../shared/calendar.js';

export const CONTRACT_TYPES = [
  'CDI',
  'CDD',
  'APPRENTICESHIP',
  'CTA',
  'PART_TIME',
  'OTHER',
] as const satisfies readonly Api.Employee['contracts'][number]['type'][];
/** Contracts the law or the agreement ends on a known day. */
const ENDS = new Set<string>(['CDD', 'APPRENTICESHIP', 'CTA']);

/** Every field as typed. An empty text is sent as `null`. */
const TEXTS = [
  'lastName',
  'firstName',
  'lastNameAr',
  'firstNameAr',
  'birthDate',
  'birthPlace',
  'nationalId',
  'birthCertificateNo',
  'fatherFirstName',
  'motherLastName',
  'motherFirstName',
  'socialSecurityNo',
  'address',
  'city',
  'postalCode',
  'phone',
  'email',
  'bankName',
  'rib',
  'ccpAccount',
  'department',
  'jobTitle',
  'biometricId',
  'hiredOn',
] as const;
type TextKey = (typeof TEXTS)[number];
/** Numbers people copy from a card, with the spaces printed on it. */
const SPACED = new Set<TextKey>(['nationalId', 'socialSecurityNo', 'rib', 'postalCode']);
type Draft = Record<TextKey, string> & {
  birthDatePresumed: boolean;
  sex: 'M' | 'F' | '';
  maritalStatus: NonNullable<Api.Employee['maritalStatus']> | '';
  dependentChildren: string;
  contributionFund: Api.Employee['contributionFund'];
  irgReducedRegime: boolean;
};

const blank: Draft = {
  ...(Object.fromEntries(TEXTS.map((key) => [key, ''])) as Record<TextKey, string>),
  hiredOn: '',
  birthDatePresumed: false,
  sex: '',
  maritalStatus: '',
  dependentChildren: '0',
  contributionFund: 'CNAS',
  irgReducedRegime: false,
};
const draftOf = (person: Api.Employee): Draft => ({
  ...(Object.fromEntries(TEXTS.map((key) => [key, person[key] ?? ''])) as Record<TextKey, string>),
  birthDatePresumed: person.birthDatePresumed,
  sex: person.sex ?? '',
  maritalStatus: person.maritalStatus ?? '',
  dependentChildren: String(person.dependentChildren),
  contributionFund: person.contributionFund,
  irgReducedRegime: person.irgReducedRegime,
});
const REQUIRED = new Set<TextKey>(['lastName', 'firstName', 'hiredOn']);
const bodyOf = (draft: Draft) => ({
  ...(Object.fromEntries(
    TEXTS.map((key) => {
      const value = (SPACED.has(key) ? draft[key].replace(/\s/g, '') : draft[key]).trim();
      return [key, value === '' && !REQUIRED.has(key) ? null : value];
    }),
  ) as Record<TextKey, string | null> & { lastName: string; firstName: string; hiredOn: string }),
  birthDatePresumed: draft.birthDatePresumed,
  sex: draft.sex || null,
  maritalStatus: draft.maritalStatus || null,
  dependentChildren: /^\d{1,2}$/.test(draft.dependentChildren)
    ? Number(draft.dependentChildren)
    : -1,
  contributionFund: draft.contributionFund,
  irgReducedRegime: draft.irgReducedRegime,
});

export interface ContractDraft {
  type: (typeof CONTRACT_TYPES)[number];
  startsOn: string;
  endsOn: string;
  trialEndsOn: string;
  baseSalary: string;
  monthlyHours: string;
  classification: string;
}
export const blankContract = (startsOn = ''): ContractDraft => ({
  type: 'CDI',
  startsOn,
  endsOn: '',
  trialEndsOn: '',
  baseSalary: '',
  monthlyHours: '173,33',
  classification: '',
});
export const contractBody = (draft: ContractDraft) => ({
  type: draft.type,
  startsOn: draft.startsOn,
  endsOn: draft.endsOn || null,
  trialEndsOn: draft.trialEndsOn || null,
  baseSalary: parseDecimalInput(draft.baseSalary) ?? draft.baseSalary,
  monthlyHours: parseDecimalInput(draft.monthlyHours) ?? draft.monthlyHours,
  classification: draft.classification.trim() || null,
});

type Errors = Readonly<Record<string, string>>;

export function ContractFields({
  draft,
  onChange,
  errors,
  prefix = '',
  /** The first contract starts the day the person is hired. */
  withStart = true,
}: {
  draft: ContractDraft;
  onChange: (change: Partial<ContractDraft>) => void;
  errors: Errors;
  prefix?: string;
  withStart?: boolean;
}) {
  const t = useT();
  const error = (key: string) => errors[`${prefix}${key}`];
  return (
    <>
      <SelectField
        label={t('field.contract')}
        value={draft.type}
        options={CONTRACT_TYPES.map((value) => ({ value, label: t(`contractName.${value}`) }))}
        onChange={(type) => {
          onChange({ type, ...(ENDS.has(type) ? {} : { endsOn: '' }) });
        }}
      />
      {withStart && (
        <DateField
          label={t('field.startsOn')}
          value={draft.startsOn}
          error={error('startsOn')}
          onChange={(startsOn) => {
            onChange({ startsOn });
          }}
        />
      )}
      <AmountField
        label={t('field.baseSalary')}
        hint={t('field.baseSalaryHint')}
        value={draft.baseSalary}
        error={error('baseSalary')}
        onChange={(baseSalary) => {
          onChange({ baseSalary });
        }}
      />
      <AmountField
        label={t('field.monthlyHours')}
        value={draft.monthlyHours}
        error={error('monthlyHours')}
        onChange={(monthlyHours) => {
          onChange({ monthlyHours });
        }}
      />
      {ENDS.has(draft.type) && (
        <DateField
          label={t('field.endsOn')}
          value={draft.endsOn}
          error={error('endsOn')}
          onChange={(endsOn) => {
            onChange({ endsOn });
          }}
        />
      )}
      <DateField
        label={t('field.trialEndsOn')}
        optional
        value={draft.trialEndsOn}
        error={error('trialEndsOn')}
        onChange={(trialEndsOn) => {
          onChange({ trialEndsOn });
        }}
      />
      <TextField
        label={t('field.classification')}
        optional
        value={draft.classification}
        error={error('classification')}
        onChange={(event) => {
          onChange({ classification: event.target.value });
        }}
      />
    </>
  );
}

const Grid = ({ children }: { children: ReactNode }) => (
  <div className="grid grid-cols-[repeat(auto-fill,minmax(min(230px,100%),1fr))] items-start gap-x-5 gap-y-4 pt-4">
    {children}
  </div>
);

function IdentityFields({
  draft,
  onChange,
  errors,
  contract,
}: {
  draft: Draft;
  onChange: (change: Partial<Draft>) => void;
  errors: Errors;
  /** On a new file only: the first contract, between who the person is and what is declared. */
  contract?: ReactNode;
}) {
  const t = useT();
  const text = (
    key: TextKey,
    extra: { code?: boolean; dir?: 'rtl'; optional?: boolean; hint?: string } = {},
  ) => (
    <TextField
      key={key}
      label={t(`field.${key}` as 'field.lastName')}
      value={draft[key]}
      error={errors[key]}
      autoComplete="off"
      {...extra}
      onChange={(event) => {
        onChange({ [key]: event.target.value });
      }}
    />
  );
  const date = (key: 'birthDate' | 'hiredOn') => (
    <DateField
      label={t(`field.${key}`)}
      value={draft[key]}
      error={errors[key]}
      onChange={(value) => {
        onChange({ [key]: value });
      }}
    />
  );
  return (
    <>
      <Section title={t('form.who')}>
        <Grid>
          {text('lastName')}
          {text('firstName')}
          {text('lastNameAr', { dir: 'rtl', optional: true })}
          {text('firstNameAr', { dir: 'rtl', optional: true })}
          {text('jobTitle')}
          {text('department', { optional: true })}
          {date('hiredOn')}
          {text('phone', { code: true, optional: true })}
        </Grid>
      </Section>
      {contract}
      <Section title={t('form.declared')} hint={t('form.declaredHint')}>
        <Grid>
          {text('socialSecurityNo', { code: true, hint: t('field.socialSecurityNoHint') })}
          <div>
            {date('birthDate')}
            <CheckField
              label={t('field.birthDatePresumed')}
              checked={draft.birthDatePresumed}
              onChange={(birthDatePresumed) => {
                onChange({ birthDatePresumed });
              }}
            />
          </div>
          {text('birthPlace')}
          <SelectField
            label={t('field.sex')}
            value={draft.sex}
            placeholder={t('field.choose')}
            options={(['M', 'F'] as const).map((value) => ({ value, label: t(`sex.${value}`) }))}
            onChange={(sex) => {
              onChange({ sex });
            }}
          />
          <SelectField
            label={t('field.maritalStatus')}
            value={draft.maritalStatus}
            placeholder={t('field.choose')}
            options={(['SINGLE', 'MARRIED', 'DIVORCED', 'WIDOWED'] as const).map((value) => ({
              value,
              label: t(`marital.${value}`),
            }))}
            onChange={(maritalStatus) => {
              onChange({ maritalStatus });
            }}
          />
          <TextField
            label={t('field.dependentChildren')}
            code
            inputMode="numeric"
            value={draft.dependentChildren}
            error={errors.dependentChildren}
            onChange={(event) => {
              onChange({ dependentChildren: event.target.value.replace(/\D/g, '').slice(0, 2) });
            }}
          />
          {text('address')}
          {text('city')}
          {text('postalCode', { code: true, optional: true })}
          {text('nationalId', { code: true, optional: true, hint: t('field.nationalIdHint') })}
        </Grid>
        <div className="mt-5 grid gap-x-10 gap-y-1 md:grid-cols-2">
          <div>
            <p className="mb-1.5 text-label text-ink2">{t('field.contributionFund')}</p>
            <Segmented
              label={t('field.contributionFund')}
              value={draft.contributionFund}
              options={[
                { value: 'CNAS', label: t('fund.CNAS') },
                { value: 'CACOBATPH', label: t('fund.CACOBATPH') },
              ]}
              onChange={(contributionFund) => {
                onChange({ contributionFund });
              }}
            />
          </div>
          <CheckField
            label={t('field.irgReducedRegime')}
            hint={t('field.irgReducedRegimeHint')}
            checked={draft.irgReducedRegime}
            onChange={(irgReducedRegime) => {
              onChange({ irgReducedRegime });
            }}
          />
        </div>
        {draft.contributionFund === 'CACOBATPH' && (
          <Grid>
            {text('fatherFirstName')}
            {text('motherLastName')}
            {text('motherFirstName')}
            {text('birthCertificateNo', { code: true, optional: true })}
          </Grid>
        )}
      </Section>
      <Section title={t('form.paid')}>
        <Grid>
          {text('bankName', { optional: true })}
          {text('rib', { code: true, optional: true, hint: t('field.ribHint') })}
          {text('ccpAccount', { code: true, optional: true })}
          {text('biometricId', { code: true, optional: true, hint: t('field.biometricIdHint') })}
        </Grid>
      </Section>
    </>
  );
}

function FormSheet({
  title,
  error,
  busy,
  submit,
  onSubmit,
  onLeave,
  children,
}: {
  title: ReactNode;
  error: unknown;
  busy: boolean;
  submit: string;
  onSubmit: () => void;
  onLeave: () => void;
  children: ReactNode;
}) {
  const t = useT();
  useShortcuts([{ combo: 'Escape', label: t('action.cancel'), run: onLeave }]);
  return (
    <form
      noValidate
      className="flex-1 bg-sheet px-6 pt-5 pb-8"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <h1 className="text-title">{title}</h1>
        <Button variant="quiet" onClick={onLeave}>
          {t('action.cancel')}
        </Button>
      </div>
      {error != null && <ErrorNotice className="mb-6" error={error} />}
      <div className="max-w-[1080px]">{children}</div>
      <PrimaryAction busy={busy} onRun={onSubmit}>
        {submit}
      </PrimaryAction>
    </form>
  );
}

export function NewEmployee() {
  const t = useT();
  const [, navigate] = useLocation();
  const [draft, setDraft] = useState<Draft>({ ...blank, hiredOn: today() });
  const [contract, setContract] = useState(() => blankContract());
  const body = {
    ...bodyOf(draft),
    contract: contractBody({ ...contract, startsOn: draft.hiredOn }),
  };
  const form = useFormCheck(api.employees.create.body, body);
  const create = useAction(api.employees.create, {
    refresh: [api.employees.list, api.payrollRuns.list, api.attendance.month],
    onDone: (person) => {
      navigate(`/payroll/employees/${person.id}`, { replace: true });
    },
  });
  const errors = { ...useServerFieldErrors(create.error), ...form.errors };
  return (
    <FormSheet
      title={t('employee.new')}
      error={create.error}
      busy={create.isPending}
      submit={t('employee.create')}
      onLeave={() => {
        navigate('/payroll/employees');
      }}
      onSubmit={() => {
        const checked = form.check();
        if (checked) create.mutate({ body: checked });
      }}
    >
      <IdentityFields
        draft={draft}
        errors={errors}
        onChange={(change) => {
          setDraft({ ...draft, ...change });
        }}
        contract={
          <Section title={t('form.contract')}>
            <Grid>
              <ContractFields
                withStart={false}
                prefix="contract."
                draft={contract}
                errors={errors}
                onChange={(change) => {
                  setContract({ ...contract, ...change });
                }}
              />
            </Grid>
          </Section>
        }
      />
    </FormSheet>
  );
}

export function EditEmployee({ id }: { id: string }) {
  const query = useApi(api.employees.get, { params: { id } });
  if (query.data) return <EditForm person={query.data} />;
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

function EditForm({ person }: { person: Api.Employee }) {
  const t = useT();
  const [, navigate] = useLocation();
  const [start] = useState(() => draftOf(person));
  const [draft, setDraft] = useState(start);
  const before = bodyOf(start) as Record<string, unknown>;
  const after = bodyOf(draft);
  // Only what was changed: a hidden account number must not be erased by its empty field.
  const changes = Object.fromEntries(
    Object.entries(after).filter(([key, value]) => before[key] !== value),
  );
  const form = useFormCheck(api.employees.update.body, { ...changes, version: person.version });
  const leave = () => {
    navigate(`/payroll/employees/${person.id}`);
  };
  const save = useAction(api.employees.update, {
    refresh: [api.employees.get, api.employees.list, api.payrollDeclarations.das],
    onDone: leave,
  });
  const errors = { ...useServerFieldErrors(save.error), ...form.errors };
  return (
    <FormSheet
      title={`${person.lastName} ${person.firstName}`}
      error={save.error}
      busy={save.isPending}
      submit={t('action.save')}
      onLeave={leave}
      onSubmit={() => {
        const body = form.check();
        if (!body) return;
        if (Object.keys(omit(body, 'version')).length === 0) leave();
        else save.mutate({ params: { id: person.id }, body });
      }}
    >
      <IdentityFields
        draft={draft}
        errors={errors}
        onChange={(change) => {
          setDraft({ ...draft, ...change });
        }}
      />
    </FormSheet>
  );
}
