import { platform } from '@zaki/contracts';
import { algiersDate } from '@zaki/i18n';
import { DateField, SelectField, TextField, useLocale } from '@zaki/ui';
import { useState } from 'react';
import type { z } from 'zod';
import { useApi } from './api.js';
import { useT } from './messages.js';

export type StartKind = 'TRIAL' | 'SUBSCRIPTION' | 'PROSPECT';

/** How a customer begins: a trial, a subscription, or only a commercial record. */
export function useStart(preset: string | null) {
  const plans = useApi(platform.subscriptions.listPlans, {});
  const [kind, setKind] = useState<StartKind>('TRIAL');
  const [days, setDays] = useState('30');
  const [plan, setPlan] = useState('');
  const [cycle, setCycle] = useState<z.output<typeof platform.billingCycle>>('MONTHLY');
  const [startsOn, setStartsOn] = useState(() => algiersDate(new Date()));
  const offered = plans.data?.items.filter((item) => item.isActive) ?? [];
  const planCode = plan || (offered.find((item) => item.preset === preset)?.code ?? '');
  return {
    kind,
    setKind,
    days,
    setDays,
    offered,
    planCode,
    setPlan,
    cycle,
    setCycle,
    startsOn,
    setStartsOn,
    body:
      kind === 'PROSPECT'
        ? { kind }
        : kind === 'TRIAL'
          ? { kind, days: /^\d+$/.test(days) ? Number(days) : days }
          : { kind, subscription: { planCode, billingCycle: cycle, startsOn } },
  };
}

export function StartFields({
  draft: {
    kind,
    days,
    setDays,
    offered,
    planCode,
    setPlan,
    cycle,
    setCycle,
    startsOn,
    setStartsOn,
  },
  errors,
}: {
  draft: ReturnType<typeof useStart>;
  errors: Record<string, string>;
}) {
  const t = useT();
  const { locale } = useLocale();
  return (
    <>
      {kind === 'TRIAL' && (
        <TextField
          code
          className="w-[130px]"
          inputMode="numeric"
          label={t('new.days')}
          value={days}
          error={errors['start.days']}
          onChange={(event) => {
            setDays(event.target.value.trim());
          }}
        />
      )}
      {kind === 'SUBSCRIPTION' && (
        <>
          <SelectField
            className="min-w-[200px]"
            label={t('subscription.plan')}
            value={planCode}
            placeholder=""
            error={errors['start.subscription.planCode']}
            options={offered.map((item) => ({
              value: item.code,
              label: locale === 'ar' ? item.nameAr : item.nameFr,
            }))}
            onChange={setPlan}
          />
          <SelectField
            className="min-w-[150px]"
            label={t('subscription.cycle')}
            value={cycle}
            options={platform.billingCycle.options.map((value) => ({
              value,
              label: t(`cycle.${value}`),
            }))}
            onChange={setCycle}
          />
          <DateField
            label={t('subscription.startsOn')}
            value={startsOn}
            error={errors['start.subscription.startsOn']}
            onChange={setStartsOn}
          />
        </>
      )}
    </>
  );
}

export const EMPTY_OWNER = { fullName: '', username: '', phone: '' };
type OwnerDraft = typeof EMPTY_OWNER;
export const ownerBody = (draft: OwnerDraft, locale: 'fr' | 'ar') => ({
  ...draft,
  phone: draft.phone.trim() || null,
  locale,
});

export function OwnerFields({
  value,
  onChange,
  errors,
}: {
  value: OwnerDraft;
  onChange: (value: OwnerDraft) => void;
  errors: Record<string, string>;
}) {
  const t = useT();
  return (
    <div className="grid gap-4 pt-4 sm:grid-cols-2">
      <TextField
        label={t('person.name')}
        value={value.fullName}
        error={errors['owner.fullName']}
        onChange={(event) => {
          onChange({ ...value, fullName: event.target.value });
        }}
      />
      <TextField
        dir="ltr"
        label={t('person.username')}
        hint={t('person.usernameHint')}
        autoCapitalize="none"
        value={value.username}
        error={errors['owner.username']}
        onChange={(event) => {
          onChange({ ...value, username: event.target.value.toLowerCase() });
        }}
      />
      <TextField
        code
        type="tel"
        label={t('contact.phone')}
        optional
        value={value.phone}
        error={errors['owner.phone']}
        onChange={(event) => {
          onChange({ ...value, phone: event.target.value });
        }}
      />
    </div>
  );
}
