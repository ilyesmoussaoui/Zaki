import {
  FLAG_KEYS,
  MODULE_KEYS,
  platform,
  PRESET_CODES,
  QUOTA_KEYS,
  type EntitlementSnapshot,
  type PresetCode,
} from '@zaki/contracts';
import {
  Button,
  cx,
  ErrorNotice,
  Notice,
  PageHead,
  Section,
  Segmented,
  SelectField,
  TextField,
  useFormCheck,
  useServerFieldErrors,
  TemporaryPasswordDialog,
} from '@zaki/ui';
import { useState } from 'react';
import { useLocation } from 'wouter';
import type { z } from 'zod';
import { useAction, useApi } from '../api.js';
import { ClientPreview } from '../client-preview.js';
import { dossierBody, DossierFields, EMPTY_DOSSIER } from '../dossier-form.js';
import { useT } from '../messages.js';
import { EMPTY_OWNER, ownerBody, OwnerFields, StartFields, useStart } from '../start-form.js';

type Preset = z.output<typeof platform.preset>;

/** `SARL Tell Négoce` → `tell-negoce`. Legal forms say nothing in an address. */
export const slugOf = (name: string): string =>
  name
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/\b(sarl|eurl|spas?|snc|ets)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');

/** What a preset gives with no exception, for the preview before the client exists. */
function presetSnapshot({ code, resolved }: Preset): EntitlementSnapshot {
  const pick = <Key extends string, Value>(keys: readonly Key[], value: (key: Key) => Value) =>
    Object.fromEntries(keys.map((key) => [key, value(key)])) as Record<Key, Value>;
  return {
    tenantId: '00000000-0000-7000-8000-000000000000',
    version: 1,
    revision: code,
    lifecycle: 'ACTIVE',
    preset: code,
    modules: pick(MODULE_KEYS, (key) => resolved.modules[key].enabled),
    flags: pick(FLAG_KEYS, (key) => resolved.flags[key].enabled),
    quotas: pick(QUOTA_KEYS, (key) => resolved.quotas[key].limit),
    resolvedAt: '1970-01-01T00:00:00Z',
  };
}

export function NewTenantScreen() {
  const t = useT();
  const [, navigate] = useLocation();
  const presets = useApi(platform.entitlements.listPresets, {});
  const [preset, setPreset] = useState<PresetCode>('GROSSISTE_ESSENTIEL');
  const [mode, setMode] = useState<z.output<typeof platform.deploymentMode>>('CLOUD');
  const [language, setLanguage] = useState<'fr' | 'ar'>('fr');
  const [displayName, setDisplayName] = useState('');
  const [slugTyped, setSlug] = useState<string | null>(null);
  const [dossier, setDossier] = useState(EMPTY_DOSSIER);
  const [owner, setOwner] = useState(EMPTY_OWNER);

  const startDraft = useStart(preset);
  const { kind: start, setKind: setStart } = startDraft;
  const prospect = start === 'PROSPECT';
  const slug = slugTyped ?? slugOf(displayName);

  const form = useFormCheck(platform.tenants.create.body, {
    displayName,
    slug,
    deploymentMode: mode,
    preset,
    defaultLocale: language,
    wilayaCode: dossier.wilayaCode || null,
    start: startDraft.body,
    ...(prospect
      ? {}
      : {
          dossier: dossierBody(dossier),
          owner: ownerBody(owner, language),
        }),
  });
  const create = useAction(platform.tenants.create, {
    refresh: [platform.tenants.list, platform.subscriptions.renewals],
  });
  const errors = { ...useServerFieldErrors(create.error), ...form.errors };
  const wrong = Object.keys(errors).length;
  const chosen = presets.data?.items.find((item) => item.code === preset);
  const created = create.data;

  return (
    <form
      noValidate
      className="flex flex-1 flex-wrap"
      onSubmit={(event) => {
        event.preventDefault();
        const body = form.check();
        if (!body) return;
        create.mutate(
          { body },
          {
            onSuccess: (answer) => {
              if (!answer.owner) navigate(`/tenants/${answer.tenant.id}`);
            },
          },
        );
      }}
    >
      <div className="min-w-0 flex-[999_1_600px] px-7 pt-6 pb-10">
        <PageHead title={t('tenants.new')} />
        <div className="mt-6 max-w-[860px]">
          <Section title={t('new.start')} hint={t(`new.start.${start}.hint`)}>
            <div className="flex flex-wrap items-end gap-x-6 gap-y-4 pt-4">
              <div>
                <Segmented
                  label={t('new.start')}
                  value={start}
                  options={(['TRIAL', 'SUBSCRIPTION', 'PROSPECT'] as const).map((value) => ({
                    value,
                    label: t(`new.start.${value}`),
                  }))}
                  onChange={setStart}
                />
              </div>
              <StartFields draft={startDraft} errors={errors} />
            </div>
          </Section>

          <Section title={t('new.account')} hint={t('new.accountHint')}>
            <div className="grid gap-4 pt-4 sm:grid-cols-2">
              <TextField
                autoFocus
                label={t('tenant.displayName')}
                value={displayName}
                error={errors.displayName}
                onChange={(event) => {
                  setDisplayName(event.target.value);
                }}
              />
              <TextField
                dir="ltr"
                label={t('new.slug')}
                hint={t('new.slugHint')}
                value={slug}
                error={errors.slug}
                onChange={(event) => {
                  setSlug(event.target.value.toLowerCase());
                }}
              />
              <SelectField
                label={t('tenants.mode')}
                hint={t(`mode.${mode}.hint`)}
                value={mode}
                options={platform.deploymentMode.options.map((value) => ({
                  value,
                  label: t(`mode.${value}`),
                }))}
                onChange={setMode}
              />
              <SelectField
                label={t('profile.locale')}
                hint={t('new.localeHint')}
                value={language}
                options={[
                  { value: 'fr', label: 'Français' },
                  { value: 'ar', label: 'العربية' },
                ]}
                onChange={setLanguage}
              />
            </div>
          </Section>

          {!prospect && (
            <>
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
              <Section title={t('new.owner')} hint={t('new.ownerHint')}>
                <OwnerFields value={owner} onChange={setOwner} errors={errors} />
              </Section>
            </>
          )}
          <div className="mt-8 grid gap-3">
            {create.error && <ErrorNotice error={create.error} />}
            {wrong > 0 && !create.error && (
              <Notice tone="bad">{t('form.wrong', { count: wrong })}</Notice>
            )}
            <Button
              type="submit"
              variant="primary"
              className="h-[52px]! justify-self-start px-8! text-[16px]!"
              busy={create.isPending}
            >
              {t(prospect ? 'new.saveProspect' : 'new.create')}
            </Button>
          </div>
        </div>
      </div>

      <aside className="min-w-0 flex-[1_1_390px] bg-desk px-7 pt-6 pb-10">
        <div className="sticky top-6">
          <h2 className="mb-3 text-name">{t('modules.preset')}</h2>
          <div role="group" aria-label={t('modules.preset')} className="mb-6 grid pt-px">
            {PRESET_CODES.map((code) => (
              <button
                key={code}
                type="button"
                aria-pressed={preset === code}
                className={cx(
                  '-mt-px border px-3.5 py-2.5 text-start',
                  preset === code
                    ? 'z-1 border-carbon bg-carbon text-sheet'
                    : 'border-ink3 bg-sheet hover:bg-well',
                )}
                onClick={() => {
                  setPreset(code);
                }}
              >
                <b className="block text-[15px] font-semibold">{t(`preset.${code}`)}</b>
                <span
                  className={cx('text-[13px]', preset === code ? 'text-carbon-wash' : 'text-ink2')}
                >
                  {t(`preset.${code}.note`)}
                </span>
              </button>
            ))}
          </div>
          <h2 className="mb-3 text-name">{t('preview.title')}</h2>
          {presets.error && <ErrorNotice error={presets.error} />}
          {chosen && <ClientPreview snapshot={presetSnapshot(chosen)} />}
        </div>
      </aside>
      {created?.owner && (
        <TemporaryPasswordDialog
          days={7}
          login={`${created.tenant.slug} / ${created.owner.username}`}
          password={created.owner.temporaryPassword}
          onDone={() => {
            navigate(`/tenants/${created.tenant.id}`);
          }}
        />
      )}
    </form>
  );
}
