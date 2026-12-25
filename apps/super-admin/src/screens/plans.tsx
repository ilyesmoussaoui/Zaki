import { platform, PRESET_CODES, type PresetCode } from '@zaki/contracts';
import { algiersDate } from '@zaki/i18n';
import {
  Amount,
  AmountField,
  Button,
  CheckField,
  Chip,
  DataTable,
  DateField,
  DateText,
  Dialog,
  EmptyState,
  ErrorNotice,
  Figure,
  PageHead,
  SelectField,
  TextField,
  useFormCheck,
  useLocale,
  useServerFieldErrors,
  useToast,
  type Column,
} from '@zaki/ui';
import { useState } from 'react';
import type { z } from 'zod';
import { can, useAction, useApi } from '../api.js';
import { useT } from '../messages.js';
import { useMe } from '../session.js';

type Plan = z.output<typeof platform.plan>;
type Cycle = z.output<typeof platform.billingCycle>;
type Open = { kind: 'new' } | { kind: 'edit'; plan: Plan } | { kind: 'price'; plan: Plan };

const CYCLES = platform.billingCycle.options;
const today = () => algiersDate(new Date());

/** The price in force today and the next one already planned. */
export function pricesOf(plan: Pick<Plan, 'prices'>, cycle: Cycle, date: string) {
  const own = plan.prices.filter((item) => item.billingCycle === cycle);
  return {
    current: own.find(
      (item) => item.validFrom <= date && (item.validTo === null || item.validTo >= date),
    ),
    next: own.filter((item) => item.validFrom > date).at(-1),
  };
}

export function PlansScreen() {
  const t = useT();
  const me = useMe();
  const { locale } = useLocale();
  const [open, setOpen] = useState<Open | null>(null);
  const { data, error, isFetching } = useApi(platform.subscriptions.listPlans, {});
  const mayEdit = can(me, platform.subscriptions.createPlan);
  const close = () => {
    setOpen(null);
  };
  const date = today();

  const columns: Column<Plan>[] = [
    {
      key: 'name',
      header: t('subscription.plan'),
      share: 1.6,
      cell: (row) => (
        <>
          <b className="font-semibold">{locale === 'ar' ? row.nameAr : row.nameFr}</b>{' '}
          {!row.isActive && <Chip>{t('plans.retired')}</Chip>}
        </>
      ),
    },
    { key: 'preset', header: t('tenants.preset'), cell: (row) => t(`preset.${row.preset}`) },
    ...CYCLES.map((cycle): Column<Plan> => ({
      key: cycle,
      header: t(`cycle.${cycle}`),
      figure: true,
      share: 1.2,
      cell: (row) => {
        const { current, next } = pricesOf(row, cycle, date);
        return (
          <>
            {current ? <Amount value={current.amountHt} /> : <span className="text-ink3">–</span>}
            {next && (
              <span className="block text-label text-ink2">
                <Figure>
                  <Amount value={next.amountHt} /> · <DateText value={next.validFrom} />
                </Figure>
              </span>
            )}
          </>
        );
      },
    })),
    ...(mayEdit
      ? [
          {
            key: 'actions',
            pinned: true,
            header: <span className="sr-only">{t('actions')}</span>,
            share: 1.8,
            cell: (row: Plan) => (
              <span className="flex justify-end gap-3">
                <Button
                  variant="quiet"
                  onClick={() => {
                    setOpen({ kind: 'edit', plan: row });
                  }}
                >
                  {t('action.edit')}
                </Button>
                <Button
                  variant="quiet"
                  className="text-carbon!"
                  onClick={() => {
                    setOpen({ kind: 'price', plan: row });
                  }}
                >
                  {t('plans.newPrice')}
                </Button>
              </span>
            ),
          },
        ]
      : []),
  ];

  const add = mayEdit && (
    <Button
      variant="primary"
      onClick={() => {
        setOpen({ kind: 'new' });
      }}
    >
      {t('plans.new')}
    </Button>
  );
  return (
    <div className="px-7 pt-6 pb-10">
      <PageHead title={t('nav.plans')} action={data?.items.length ? add : undefined} />
      <p className="mt-2 mb-5 max-w-[72ch] text-ink2">{t('plans.hint')}</p>
      {error ? (
        <ErrorNotice error={error} />
      ) : (
        <DataTable
          label={t('nav.plans')}
          columns={columns}
          rows={data?.items}
          rowKey={(row) => row.code}
          loading={isFetching}
          minWidth={1000}
          empty={
            <EmptyState title={t('plans.none')} action={add || undefined}>
              {t('plans.noneHint')}
            </EmptyState>
          }
        />
      )}
      {(open?.kind === 'new' || open?.kind === 'edit') && (
        <PlanDialog
          plan={open.kind === 'edit' ? open.plan : null}
          onClose={close}
          onCreated={(plan) => {
            // A plan without a price cannot be sold, so its first price follows at once.
            setOpen({ kind: 'price', plan });
          }}
        />
      )}
      {open?.kind === 'price' && <PriceDialog plan={open.plan} onClose={close} />}
    </div>
  );
}

const codeOf = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '_')
    .replace(/^[_0-9]+|_+$/g, '')
    .slice(0, 60);

function PlanDialog({
  plan,
  onClose,
  onCreated,
}: {
  plan: Plan | null;
  onClose: () => void;
  onCreated: (plan: Plan) => void;
}) {
  const t = useT();
  const toast = useToast();
  const [nameFr, setNameFr] = useState(plan?.nameFr ?? '');
  const [nameAr, setNameAr] = useState(plan?.nameAr ?? '');
  const [preset, setPreset] = useState<PresetCode>(plan?.preset ?? 'GROSSISTE_ESSENTIEL');
  const [isActive, setActive] = useState(plan?.isActive ?? true);
  const values = { nameFr, nameAr, preset };
  const createForm = useFormCheck(platform.subscriptions.createPlan.body, {
    ...values,
    code: codeOf(nameFr),
  });
  const editForm = useFormCheck(platform.subscriptions.updatePlan.body, { ...values, isActive });
  const refresh = [platform.subscriptions.listPlans];
  const create = useAction(platform.subscriptions.createPlan, { refresh, onDone: onCreated });
  const update = useAction(platform.subscriptions.updatePlan, {
    refresh,
    onDone: () => {
      onClose();
      toast(t('plans.saved'));
    },
  });
  const failure = create.error ?? update.error;
  const errors = { ...useServerFieldErrors(failure), ...(plan ? editForm : createForm).errors };
  return (
    <Dialog
      title={plan ? plan.nameFr : t('plans.new')}
      onClose={onClose}
      onSubmit={() => {
        if (plan) {
          const body = editForm.check();
          if (body) update.mutate({ params: { code: plan.code }, body });
        } else {
          const body = createForm.check();
          if (body) create.mutate({ body });
        }
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={create.isPending || update.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      {failure && <ErrorNotice error={failure} />}
      <TextField
        label={t('plans.nameFr')}
        value={nameFr}
        error={errors.nameFr ?? errors.code}
        onChange={(event) => {
          setNameFr(event.target.value);
        }}
      />
      <TextField
        label={t('plans.nameAr')}
        dir="rtl"
        lang="ar"
        value={nameAr}
        error={errors.nameAr}
        onChange={(event) => {
          setNameAr(event.target.value);
        }}
      />
      <SelectField
        label={t('tenants.preset')}
        hint={t('plans.presetHint')}
        value={preset}
        options={PRESET_CODES.map((code) => ({ value: code, label: t(`preset.${code}`) }))}
        onChange={setPreset}
      />
      {plan && (
        <CheckField
          label={t('plans.active')}
          hint={t('plans.activeHint')}
          checked={isActive}
          onChange={setActive}
        />
      )}
    </Dialog>
  );
}

function PriceDialog({ plan, onClose }: { plan: Plan; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const { locale } = useLocale();
  const [billingCycle, setCycle] = useState<Cycle>('MONTHLY');
  const [amount, setAmount] = useState<{ typed: string; wire: string | null }>({
    typed: '',
    wire: null,
  });
  const [validFrom, setValidFrom] = useState(today);
  const last = plan.prices.find((item) => item.billingCycle === billingCycle);
  const form = useFormCheck(platform.subscriptions.addPlanPrice.body, {
    billingCycle,
    amountHt: amount.wire ?? amount.typed,
    validFrom,
  });
  const add = useAction(platform.subscriptions.addPlanPrice, {
    refresh: [platform.subscriptions.listPlans],
    onDone: () => {
      onClose();
      toast(t('plans.priceSaved'));
    },
  });
  const tooEarly = last !== undefined && validFrom <= last.validFrom;
  return (
    <Dialog
      title={t('plans.priceTitle', { plan: locale === 'ar' ? plan.nameAr : plan.nameFr })}
      onClose={onClose}
      onSubmit={() => {
        const body = form.check();
        if (body && !tooEarly) add.mutate({ params: { code: plan.code }, body });
      }}
      footer={
        <>
          <Button onClick={onClose}>{t('action.cancel')}</Button>
          <Button type="submit" variant="primary" busy={add.isPending}>
            {t('action.save')}
          </Button>
        </>
      }
    >
      <p className="text-ink2">{t('plans.priceHint')}</p>
      {add.error && <ErrorNotice error={add.error} />}
      <SelectField
        label={t('subscription.cycle')}
        value={billingCycle}
        options={CYCLES.map((value) => ({ value, label: t(`cycle.${value}`) }))}
        onChange={setCycle}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <AmountField
          label={t('subscription.amount')}
          value={amount.typed}
          error={form.errors.amountHt}
          onChange={(typed, wire) => {
            setAmount({ typed, wire });
          }}
        />
        <DateField
          label={t('plans.from')}
          value={validFrom}
          error={form.errors.validFrom ?? (tooEarly ? t('plans.fromTooEarly') : undefined)}
          onChange={setValidFrom}
        />
      </div>
    </Dialog>
  );
}
