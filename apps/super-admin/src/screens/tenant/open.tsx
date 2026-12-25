import { platform } from '@zaki/contracts';
import {
  Button,
  ErrorNotice,
  Notice,
  Section,
  Segmented,
  TemporaryPasswordDialog,
  useFormCheck,
  useServerFieldErrors,
  useToast,
} from '@zaki/ui';
import { keyOf } from '@zaki/ui/data';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useAction } from '../../api.js';
import { dossierBody, DossierFields, EMPTY_DOSSIER } from '../../dossier-form.js';
import { useT } from '../../messages.js';
import { EMPTY_OWNER, ownerBody, OwnerFields, StartFields, useStart } from '../../start-form.js';

const REFRESH = [platform.tenants.get, platform.tenants.list, platform.entitlements.get];

/** Turns a prospect into a customer, asking only for what its record does not hold yet. */
export function OpenTenant({ tenant }: { tenant: platform.Tenant }) {
  const t = useT();
  const toast = useToast();
  const client = useQueryClient();
  const start = useStart(tenant.preset);
  const [dossier, setDossier] = useState({
    ...EMPTY_DOSSIER,
    wilayaCode: tenant.wilayaCode ?? '',
  });
  const [owner, setOwner] = useState({ ...EMPTY_OWNER, fullName: tenant.contactName ?? '' });
  const [created, setCreated] = useState<{ username: string; temporaryPassword: string } | null>(
    null,
  );
  const needsCompany = tenant.dossiers.length === 0;
  const form = useFormCheck(platform.tenants.open.body, {
    version: tenant.version,
    start: start.body,
    ...(needsCompany ? { dossier: dossierBody(dossier) } : {}),
    owner: ownerBody(owner, tenant.defaultLocale === 'ar' ? 'ar' : 'fr'),
  });
  const open = useAction(platform.tenants.open, {
    onDone: (answer) => {
      if (answer.owner) setCreated(answer.owner);
    },
  });
  // The page around this form changes as soon as the customer is open, so the refresh waits
  // until the password has been noted.
  const reload = () => {
    for (const endpoint of REFRESH) void client.invalidateQueries({ queryKey: keyOf(endpoint) });
  };
  const errors = { ...useServerFieldErrors(open.error), ...form.errors };
  const wrong = Object.keys(errors).length;
  return (
    <form
      noValidate
      className="max-w-[916px] px-7 pt-6 pb-10"
      onSubmit={(event) => {
        event.preventDefault();
        const body = form.check();
        if (body) open.mutate({ params: { id: tenant.id }, body });
      }}
    >
      <Section title={t('open.title')} hint={t('open.hint')}>
        <div className="flex flex-wrap items-end gap-x-6 gap-y-4 pt-4">
          <Segmented
            label={t('new.start')}
            value={start.kind}
            options={(['TRIAL', 'SUBSCRIPTION'] as const).map((value) => ({
              value,
              label: t(`new.start.${value}`),
            }))}
            onChange={start.setKind}
          />
          <StartFields draft={start} errors={errors} />
        </div>
      </Section>
      {needsCompany && (
        <Section title={t('new.company')} hint={t('new.companyHint')}>
          <div className="pt-4">
            <DossierFields
              prefix="dossier."
              value={dossier}
              onChange={setDossier}
              errors={errors}
            />
          </div>
        </Section>
      )}
      <Section title={t('new.owner')} hint={t('new.ownerHint')}>
        <OwnerFields value={owner} onChange={setOwner} errors={errors} />
      </Section>
      <div className="mt-8 grid gap-3">
        {open.error && <ErrorNotice error={open.error} />}
        {wrong > 0 && !open.error && (
          <Notice tone="bad">{t('form.wrong', { count: wrong })}</Notice>
        )}
        <Button
          type="submit"
          variant="primary"
          className="h-[52px]! justify-self-start px-8! text-[16px]!"
          busy={open.isPending}
        >
          {t('open.confirm')}
        </Button>
      </div>
      {created && (
        <TemporaryPasswordDialog
          days={7}
          login={`${tenant.slug} / ${created.username}`}
          password={created.temporaryPassword}
          onDone={() => {
            setCreated(null);
            toast(t('open.done'));
            reload();
          }}
        />
      )}
    </form>
  );
}
