import {
  AmountField,
  Box,
  Button,
  CheckField,
  Chip,
  cx,
  DataTable,
  DateField,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Amount,
  Figure,
  LoadingLine,
  problemOf,
  Section,
  SelectField,
  TextField,
  useServerFieldErrors,
  useShortcuts,
  useToast,
  Workspace,
  type Column,
} from '@zaki/ui';
import { api, type api as Api } from '@zaki/contracts';
import { algiersDate, formatRate, parseDecimalInput } from '@zaki/i18n';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { useAction, useApi } from '../api.js';
import { compare, isZero, typing } from '../decimal.js';
import { useSession } from '../session.js';
import { useAllPages } from '../shared/all-pages.js';
import { ConfirmDialog } from '../shared/confirm-dialog.js';
import { LedgerPage } from '../shared/ledger.js';
import { useNames } from '../shared/names.js';
import { PrimaryAction } from '../shell/primary-action.js';
import { useT } from './messages.js';
import { PLANS } from './month-nav.js';
import { CommissionTabs } from './parts.js';
import { Staircase, type Mode } from './staircase.js';

type Plan = Api.CommissionPlan;
type Basis = Plan['basis'];
const BASES = ['COLLECTED_AMOUNT', 'COLLECTED_HT', 'COLLECTED_MARGIN'] as const;
const MODES = ['PROGRESSIVE', 'WHOLE'] as const;
const REFRESH = [
  api.commissionPlans.list,
  api.commissions.month,
  api.commissions.detail,
  api.commissions.mine,
];
/** The answers of these calls that say more than "unknown format". */
const SAID = ['already_on_plan', 'before_start'] as const;
function useRefusals(error: unknown): Record<string, string> {
  const t = useT();
  const usual = useServerFieldErrors(error);
  const own = (error ? (problemOf(error).fields ?? []) : []).flatMap(({ path, code }) => {
    const said = SAID.find((known) => known === code);
    return said ? [[path, t(`error.${said}`)] as const] : [];
  });
  return { ...usual, ...Object.fromEntries(own) };
}
const today = () => algiersDate(new Date());
const isCurrent = ({ validTo }: Plan['assignments'][number]) =>
  validTo === null || validTo >= today();

export function Plans() {
  const t = useT();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [archived, setArchived] = useState(false);
  const list = useApi(
    api.commissionPlans.list,
    { query: archived ? { archived: 'true' } : {} },
    { keepPrevious: true },
  );
  const columns: Column<Plan>[] = [
    {
      key: 'name',
      header: t('plans.name'),
      share: 2.2,
      cell: (row) => (
        <>
          <b className="font-semibold">
            <bdi>{row.name}</bdi>
          </b>{' '}
          {row.archived && <Chip>{t('plans.archived')}</Chip>}
        </>
      ),
    },
    {
      key: 'code',
      header: t('plans.code'),
      share: 0.9,
      cell: (row) => <Figure className="text-ink2">{row.code}</Figure>,
    },
    {
      key: 'basis',
      header: t('plans.on'),
      share: 1.6,
      cell: (row) => t(`basis.${row.basis}`),
    },
    {
      key: 'rates',
      header: t('plans.rates'),
      share: 2,
      cell: (row) => <Rates plan={row} />,
    },
    {
      key: 'people',
      header: t('plans.people'),
      figure: true,
      share: 0.8,
      cell: (row) => (
        <Figure>{new Set(row.assignments.filter(isCurrent).map(({ rep }) => rep.id)).size}</Figure>
      ),
    },
  ];
  return (
    <div className="flex flex-1 flex-col bg-sheet">
      <div className="-mb-3 px-6 pt-3">
        <CommissionTabs current="plans" />
      </div>
      <LedgerPage
        title={t('plans.title')}
        hint={t('plans.hint')}
        filters={
          <CheckField label={t('plans.showArchived')} checked={archived} onChange={setArchived} />
        }
      >
        {list.error ? (
          <ErrorNotice error={list.error} onRetry={() => void list.refetch()} />
        ) : (
          <DataTable
            label={t('plans.title')}
            columns={columns}
            rows={list.data?.items}
            rowKey={(row) => row.id}
            rowHref={(row) => `${PLANS}/${row.id}`}
            loading={list.isFetching}
            empty={<EmptyState title={t('plans.none')}>{t('plans.noneHint')}</EmptyState>}
          />
        )}
        {can(api.commissionPlans.create) && (
          <PrimaryAction
            combo="F3"
            onRun={() => {
              navigate(`${PLANS}/new`);
            }}
          >
            {t('plans.new')}
          </PrimaryAction>
        )}
      </LedgerPage>
    </div>
  );
}

/** From the lowest rate to the best one, over all the scales. */
function Rates({ plan }: { plan: Plan }) {
  const rates = plan.ladders.flatMap(({ tiers }) => tiers.map(({ rate }) => rate)).sort(compare);
  const [low, high] = [rates[0], rates.at(-1)];
  if (low === undefined || high === undefined) return null;
  return (
    <Figure>
      {compare(low, high) === 0 ? formatRate(low) : `${formatRate(low)} – ${formatRate(high)}`}
    </Figure>
  );
}

export function PlanEditor({ id }: { id: string }) {
  const { can } = useSession();
  const isNew = id === 'new';
  const list = useApi(
    api.commissionPlans.list,
    { query: { archived: 'true' } },
    { enabled: !isNew },
  );
  const plan = list.data?.items.find((item) => item.id === id);
  if (isNew) return can(api.commissionPlans.create) ? <PlanSheet plan={null} /> : null;
  if (plan) return <PlanSheet key={plan.version} plan={plan} />;
  return (
    <div className="flex-1 bg-sheet">
      <LoadingLine active={list.isFetching} />
      {list.error && <ErrorNotice className="m-6" error={list.error} />}
    </div>
  );
}

/** Rows as they are typed. Text becomes a figure when the plan is saved. */
interface Typed {
  readonly from: string;
  readonly rate: string;
}
interface TypedLadder {
  readonly familyId: string | null;
  readonly tiers: readonly Typed[];
}
const START: TypedLadder = { familyId: null, tiers: [{ from: '0', rate: '' }] };
const typedOf = (plan: Plan): TypedLadder[] =>
  plan.ladders.map(({ family, tiers }) => ({
    familyId: family?.id ?? null,
    tiers: tiers.map(({ from, rate }) => ({ from: typing(from), rate: typing(rate) })),
  }));

const rateOf = (typed: string): string | null => {
  const value = parseDecimalInput(typed);
  return value !== null && /^\d{1,3}(\.\d{1,4})?$/.test(value) && compare(value, '100') <= 0
    ? value
    : null;
};

function PlanSheet({ plan }: { plan: Plan | null }) {
  const t = useT();
  const name = useNames();
  const toast = useToast();
  const { can } = useSession();
  const [, navigate] = useLocation();
  const [title, setTitle] = useState(plan?.name ?? '');
  const [code, setCode] = useState(plan?.code ?? '');
  const [basis, setBasis] = useState<Basis>(plan?.basis ?? 'COLLECTED_HT');
  const [mode, setMode] = useState<Mode>(plan?.tierMode ?? 'PROGRESSIVE');
  const [ladders, setLadders] = useState<readonly TypedLadder[]>(plan ? typedOf(plan) : [START]);
  const [tried, setTried] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const families = useApi(api.productFamilies.list, {}, { enabled: can(api.productFamilies.list) });
  const mayEdit = plan ? !plan.archived && can(api.commissionPlans.update) : true;

  const create = useAction(api.commissionPlans.create, {
    refresh: REFRESH,
    onDone: ({ id }) => {
      toast(t('plan.saved'));
      navigate(`${PLANS}/${id}`);
    },
  });
  const update = useAction(api.commissionPlans.update, {
    refresh: REFRESH,
    onDone: () => {
      setArchiving(false);
      toast(t('plan.saved'));
    },
  });
  const failure = create.error ?? update.error;
  const refused = useServerFieldErrors(failure);

  const read = ladders.map(({ familyId, tiers }) => ({
    familyId,
    tiers: tiers.map(({ from, rate }) => ({ from: parseDecimalInput(from), rate: rateOf(rate) })),
  }));
  const problems = new Map<string, string>();
  for (const [i, { tiers }] of read.entries()) {
    for (const [j, tier] of tiers.entries()) {
      const before = tiers[j - 1]?.from;
      if (tier.rate === null) problems.set(`${i}.${j}.rate`, t('error.rate'));
      if (tier.from === null) problems.set(`${i}.${j}.from`, t('error.amount'));
      else if (j === 0 && !isZero(tier.from))
        problems.set(`${i}.${j}.from`, t('error.must_start_at_zero'));
      else if (before && compare(tier.from, before) <= 0)
        problems.set(`${i}.${j}.from`, t('error.must_rise'));
    }
  }
  const save = () => {
    setTried(true);
    if (problems.size > 0 || !title.trim() || (!plan && !code.trim())) return;
    const body = {
      name: title.trim(),
      basis,
      tierMode: mode,
      ladders: read.map(({ familyId, tiers }) => ({
        familyId,
        tiers: tiers.map(({ from, rate }) => ({ from: from ?? '0', rate: rate ?? '0' })),
      })),
    };
    if (plan) update.mutate({ params: { id: plan.id }, body: { ...body, version: plan.version } });
    else create.mutate({ body: { ...body, code: code.trim() } });
  };
  useShortcuts([
    {
      combo: 'Escape',
      label: t('action.close'),
      run: () => {
        navigate(PLANS);
      },
    },
  ]);

  const familyName = (id: string | null) => {
    if (id === null) return t(ladders.length > 1 ? 'scale.others' : 'scale.general');
    const family =
      families.data?.items.find((item) => item.id === id) ??
      plan?.ladders.find((ladder) => ladder.family?.id === id)?.family;
    return family ? name(family.nameFr, family.nameAr) : '…';
  };
  const free = families.data?.items.filter(
    (item) => !ladders.some(({ familyId }) => familyId === item.id),
  );
  const change = (index: number, tiers: readonly Typed[]) => {
    setLadders(ladders.map((ladder, i) => (i === index ? { ...ladder, tiers } : ladder)));
  };

  return (
    <Workspace
      wide
      aside={
        <Box title={t('plan.preview')}>
          <div className="grid gap-6 pt-1">
            {read.map(({ familyId, tiers }, index) => (
              <div key={familyId ?? 'general'}>
                {read.length > 1 && <p className="mb-2 font-medium">{familyName(familyId)}</p>}
                <Staircase
                  mode={mode}
                  steps={tiers.map((tier, j) => ({
                    from: tier.from ?? ladders[index]?.tiers[j - 1]?.from.replace(/\D/g, '') ?? '0',
                    rate: tier.rate ?? '0',
                  }))}
                />
              </div>
            ))}
          </div>
          <p className="mt-4 text-ink2">{t(`mode.${mode}.hint`)}</p>
        </Box>
      }
    >
      <div className="grid gap-7 px-6 pt-5 pb-8">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <h1 className="text-title">{plan ? <bdi>{plan.name}</bdi> : t('plans.new')}</h1>
          {plan && mayEdit && (
            <Button
              variant="quiet"
              onClick={() => {
                setArchiving(true);
              }}
            >
              {t('plan.archive')}
            </Button>
          )}
          {plan?.archived && <Chip>{t('plans.archived')}</Chip>}
        </div>
        {failure && !archiving && <ErrorNotice error={failure} />}
        <fieldset disabled={!mayEdit} className="grid gap-7">
          <div className="grid gap-4 min-[700px]:grid-cols-[2fr_1fr]">
            <TextField
              autoFocus={!plan}
              label={t('plans.name')}
              value={title}
              maxLength={160}
              error={tried && !title.trim() ? t('field.required') : undefined}
              onChange={(event) => {
                setTitle(event.target.value);
              }}
            />
            {!plan && (
              <TextField
                code
                label={t('plans.code')}
                hint={t('plans.codeHint')}
                value={code}
                maxLength={30}
                error={tried && !code.trim() ? t('field.required') : refused['code']}
                onChange={(event) => {
                  setCode(event.target.value.toUpperCase());
                }}
              />
            )}
          </div>
          <Choices
            label={t('plans.on')}
            value={basis}
            onChange={setBasis}
            options={BASES.map((key) => ({
              key,
              label: t(`basis.${key}`),
              hint: t(`basis.${key}.hint`),
            }))}
          />
          <Choices
            label={t('plan.mode')}
            value={mode}
            onChange={setMode}
            options={MODES.map((key) => ({
              key,
              label: t(`mode.${key}`),
              hint: t(`mode.${key}.hint`),
            }))}
          />
          {ladders.map((ladder, index) => (
            <LadderTable
              key={ladder.familyId ?? 'general'}
              title={familyName(ladder.familyId)}
              tiers={ladder.tiers}
              editable={mayEdit}
              errorOf={(row, field) =>
                tried ? problems.get(`${index}.${row}.${field}`) : undefined
              }
              onChange={(tiers) => {
                change(index, tiers);
              }}
              onRemove={
                ladders.length > 1
                  ? () => {
                      setLadders(ladders.filter((_, i) => i !== index));
                    }
                  : undefined
              }
            />
          ))}
          {mayEdit && (
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
              {free && free.length > 0 && (
                <select
                  aria-label={t('plan.addFamily')}
                  className="h-(--control) rounded-paper border border-ink3 bg-sheet px-2.5 font-medium"
                  value=""
                  onChange={(event) => {
                    const familyId = event.target.value;
                    setLadders([...ladders, { ...START, familyId }]);
                  }}
                >
                  <option value="" disabled>
                    {t('plan.addFamily')}
                  </option>
                  {free.map((item) => (
                    <option key={item.id} value={item.id}>
                      {name(item.nameFr, item.nameAr)}
                    </option>
                  ))}
                </select>
              )}
              {!ladders.some(({ familyId }) => familyId === null) && (
                <>
                  <Button
                    variant="quiet"
                    onClick={() => {
                      setLadders([...ladders, START]);
                    }}
                  >
                    {t('plan.addGeneral')}
                  </Button>
                  <span className="text-ink2">{t('plan.noGeneral')}</span>
                </>
              )}
            </div>
          )}
        </fieldset>
        {plan && mayEdit && <p className="text-ink2">{t('plan.keeps')}</p>}
        {plan && <People plan={plan} />}
      </div>
      {mayEdit && (
        <PrimaryAction busy={create.isPending || update.isPending} onRun={save}>
          {t('action.save')}
        </PrimaryAction>
      )}
      {archiving && plan && (
        <ConfirmDialog
          danger
          title={t('plan.archive')}
          confirm={t('plan.archive')}
          error={update.error}
          busy={update.isPending}
          onConfirm={() => {
            update.mutate({
              params: { id: plan.id },
              body: { version: plan.version, archived: true },
            });
          }}
          onClose={() => {
            setArchiving(false);
          }}
        >
          <p>{t('plan.archiveText')}</p>
        </ConfirmDialog>
      )}
    </Workspace>
  );
}

/** A choice whose consequence needs a sentence, all of them in sight. */
function Choices<Key extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: Key;
  options: readonly { key: Key; label: string; hint: string }[];
  onChange: (key: Key) => void;
}) {
  return (
    <div role="radiogroup" aria-label={label}>
      <p className="mb-1.5 text-name">{label}</p>
      <div className="flex flex-wrap border border-ink3">
        {options.map((option) => {
          const active = option.key === value;
          return (
            <label
              key={option.key}
              className={cx(
                'min-w-[200px] flex-1 cursor-pointer border-s border-rule px-3.5 py-2.5 first:border-s-0',
                'has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-carbon',
                active ? 'bg-carbon-wash' : 'hover:bg-well',
              )}
            >
              <span className="flex items-center gap-2 font-semibold">
                <input
                  type="radio"
                  name={label}
                  className="size-4 accent-carbon"
                  checked={active}
                  onChange={() => {
                    onChange(option.key);
                  }}
                />
                {option.label}
              </span>
              <span className="mt-0.5 block text-label text-ink2">{option.hint}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

function LadderTable({
  title,
  tiers,
  editable,
  errorOf,
  onChange,
  onRemove,
}: {
  title: string;
  tiers: readonly Typed[];
  editable: boolean;
  errorOf: (row: number, field: 'from' | 'rate') => string | undefined;
  onChange: (tiers: readonly Typed[]) => void;
  onRemove: (() => void) | undefined;
}) {
  const t = useT();
  const set = (index: number, part: Partial<Typed>) => {
    onChange(tiers.map((tier, i) => (i === index ? { ...tier, ...part } : tier)));
  };
  return (
    <section>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-name">{title}</h2>
        {onRemove && editable && (
          <Button variant="quiet" onClick={onRemove}>
            {t('plan.removeFamily')}
          </Button>
        )}
      </div>
      <ol className="grid gap-3 border-t border-ink pt-3">
        {tiers.map((tier, index) => (
          <li
            key={index}
            className="grid max-w-[620px] grid-cols-[90px_1fr_110px_44px] items-start gap-3"
          >
            <span className="pt-8 text-ink2">{t('plan.tier', { number: index + 1 })}</span>
            <AmountField
              label={t('scale.from')}
              value={tier.from}
              disabled={index === 0 || !editable}
              error={errorOf(index, 'from')}
              onChange={(from) => {
                set(index, { from });
              }}
            />
            <AmountField
              label={`${t('scale.rate')}, %`}
              value={tier.rate}
              disabled={!editable}
              error={errorOf(index, 'rate')}
              onChange={(rate) => {
                set(index, { rate });
              }}
            />
            {index > 0 && editable && (
              <Button
                variant="quiet"
                className="mt-[22px] text-[20px]"
                aria-label={t('plan.removeTier', { number: index + 1 })}
                onClick={() => {
                  onChange(tiers.filter((_, i) => i !== index));
                }}
              >
                ×
              </Button>
            )}
          </li>
        ))}
      </ol>
      {editable && tiers.length < 20 && (
        <Button
          className="mt-3"
          onClick={() => {
            onChange([...tiers, { from: '', rate: '' }]);
          }}
        >
          {t('plan.addTier')}
        </Button>
      )}
    </section>
  );
}

type Assignment = Plan['assignments'][number];

function People({ plan }: { plan: Plan }) {
  const t = useT();
  const { can } = useSession();
  const [editing, setEditing] = useState<Assignment | 'new' | null>(null);
  const mayAdd = !plan.archived && can(api.commissionPlans.assign) && can(api.salesReps.list);
  const columns: Column<Assignment>[] = [
    {
      key: 'rep',
      header: t('plan.rep'),
      share: 2.2,
      cell: (row) => (
        <b className="font-semibold">
          <bdi>{row.rep.fullName}</bdi>
        </b>
      ),
    },
    {
      key: 'from',
      header: t('plan.from'),
      share: 1,
      cell: (row) => <DateText value={row.validFrom} />,
    },
    {
      key: 'to',
      header: t('plan.to'),
      share: 1,
      cell: (row) => row.validTo && <DateText value={row.validTo} />,
    },
    {
      key: 'target',
      header: t('plan.target'),
      figure: true,
      share: 1.3,
      cell: (row) => row.monthlyTarget && <Amount value={row.monthlyTarget} />,
    },
    {
      key: 'actions',
      header: '',
      share: 0.9,
      pinned: true,
      cell: (row) =>
        !plan.archived &&
        can(api.commissionPlans.updateAssignment) && (
          <span className="flex justify-end">
            <Button
              variant="quiet"
              onClick={() => {
                setEditing(row);
              }}
            >
              {t('plan.change')}
            </Button>
          </span>
        ),
    },
  ];
  return (
    <Section
      ruled={false}
      title={t('plan.people')}
      action={
        mayAdd && (
          <Button
            onClick={() => {
              setEditing('new');
            }}
          >
            {t('plan.add')}
          </Button>
        )
      }
    >
      <DataTable
        label={t('plan.people')}
        minWidth={600}
        columns={columns}
        rows={plan.assignments}
        rowKey={(row) => row.id}
        empty={<EmptyState title={t('plan.nobody')}>{t('plan.nobodyHint')}</EmptyState>}
      />
      {editing && (
        <AssignmentDialog
          plan={plan}
          assignment={editing === 'new' ? null : editing}
          onClose={() => {
            setEditing(null);
          }}
        />
      )}
    </Section>
  );
}

const ISO = /^\d{4}-\d{2}-\d{2}$/;

function AssignmentDialog({
  plan,
  assignment,
  onClose,
}: {
  plan: Plan;
  assignment: Assignment | null;
  onClose: () => void;
}) {
  const t = useT();
  const reps = useAllPages(api.salesReps.list, { query: {} }, { enabled: assignment === null });
  const [salesRepId, setSalesRepId] = useState('');
  const [from, setFrom] = useState(assignment?.validFrom ?? `${today().slice(0, 7)}-01`);
  const [to, setTo] = useState(assignment?.validTo ?? '');
  const [target, setTarget] = useState(typing(assignment?.monthlyTarget));
  const [tried, setTried] = useState(false);
  const options = { refresh: REFRESH, onDone: onClose };
  const assign = useAction(api.commissionPlans.assign, options);
  const update = useAction(api.commissionPlans.updateAssignment, options);
  const failure = assign.error ?? update.error;
  const refused = useRefusals(failure);
  const amount = target.trim() ? parseDecimalInput(target) : null;
  const errors = {
    rep: !assignment && !salesRepId ? t('field.required') : undefined,
    from: ISO.test(from) ? undefined : t('field.invalid'),
    to: to && !ISO.test(to) ? t('field.invalid') : to && to < from ? t('error.before_start') : null,
    target: target.trim() && amount === null ? t('error.amount') : undefined,
  };
  return (
    <Dialog
      title={assignment ? assignment.rep.fullName : t('plan.add')}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (errors.rep ?? errors.from ?? errors.to ?? errors.target) return;
        const common = { validTo: to || null, monthlyTarget: amount };
        if (assignment) {
          update.mutate({ params: { id: plan.id, assignmentId: assignment.id }, body: common });
        } else {
          assign.mutate({
            params: { id: plan.id },
            body: { salesRepId, validFrom: from, ...common },
          });
        }
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={assign.isPending || update.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {failure && <ErrorNotice error={failure} />}
      {reps.error && <ErrorNotice error={reps.error} />}
      {!assignment && (
        <SelectField
          label={t('plan.rep')}
          value={salesRepId}
          placeholder={t('pay.choose')}
          hint={reps.data?.length === 0 ? t('plan.noRep') : undefined}
          error={(tried ? errors.rep : undefined) ?? refused['salesRepId']}
          options={(reps.data ?? []).map((rep) => ({ value: rep.id, label: rep.fullName }))}
          onChange={setSalesRepId}
        />
      )}
      <div className="grid grid-cols-2 gap-4">
        <DateField
          label={t('plan.from')}
          value={from}
          disabled={assignment !== null}
          error={(tried ? errors.from : undefined) ?? refused['validFrom']}
          onChange={setFrom}
        />
        <DateField
          label={t('plan.to')}
          optional
          hint={t('plan.toHint')}
          value={to}
          error={(tried ? errors.to : undefined) ?? refused['validTo']}
          onChange={setTo}
        />
      </div>
      <AmountField
        label={t('plan.target')}
        optional
        hint={t('plan.targetHint')}
        value={target}
        error={tried ? errors.target : undefined}
        onChange={setTarget}
      />
    </Dialog>
  );
}
