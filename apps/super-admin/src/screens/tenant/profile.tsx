import { platform } from '@zaki/contracts';
import {
  Button,
  ErrorNotice,
  Section,
  Segmented,
  TextAreaField,
  TextField,
  useFormCheck,
  useToast,
} from '@zaki/ui';
import { useState } from 'react';
import { can, useAction } from '../../api.js';
import { useT } from '../../messages.js';
import { ReasonDialog } from '../../reason-dialog.js';
import { useMe } from '../../session.js';

type Change = 'SUSPEND' | 'REACTIVATE' | 'ARCHIVE';
const REFRESH = [platform.tenants.get, platform.tenants.list, platform.entitlements.get];

export function ProfileTab({ tenant }: { tenant: platform.Tenant }) {
  const t = useT();
  const me = useMe();
  const toast = useToast();
  const [draft, setDraft] = useState({
    displayName: tenant.displayName,
    contactName: tenant.contactName ?? '',
    contactPhone: tenant.contactPhone ?? '',
    contactEmail: tenant.contactEmail ?? '',
    internalNotes: tenant.internalNotes ?? '',
    defaultLocale: tenant.defaultLocale,
  });
  const [confirming, setConfirming] = useState<Change | null>(null);
  const editable = can(me, platform.tenants.update);
  const form = useFormCheck(platform.tenants.update.body, {
    displayName: draft.displayName,
    contactName: draft.contactName.trim() || null,
    contactPhone: draft.contactPhone.trim() || null,
    contactEmail: draft.contactEmail.trim() || null,
    internalNotes: draft.internalNotes.trim() || null,
    defaultLocale: draft.defaultLocale,
    version: tenant.version,
  });
  const update = useAction(platform.tenants.update, {
    refresh: REFRESH,
    onDone: () => {
      toast(t('profile.saved'));
    },
  });
  const closing = {
    refresh: REFRESH,
    onDone: () => {
      setConfirming(null);
      toast(t('profile.statusChanged'));
    },
  };
  const suspend = useAction(platform.tenants.suspend, closing);
  const reactivate = useAction(platform.tenants.reactivate, closing);
  const archive = useAction(platform.tenants.archive, closing);
  const actions = { SUSPEND: suspend, REACTIVATE: reactivate, ARCHIVE: archive };
  const offered = (['REACTIVATE', 'SUSPEND', 'ARCHIVE'] as const).filter((action) =>
    tenant.actions.includes(action),
  );

  const text = (key: 'displayName' | 'contactName' | 'contactPhone' | 'contactEmail') => ({
    value: draft[key],
    disabled: !editable,
    error: form.errors[key],
    onChange: (event: { target: { value: string } }) => {
      setDraft({ ...draft, [key]: event.target.value });
    },
  });

  return (
    <div className="flex flex-1 flex-wrap">
      <form
        noValidate
        className="min-w-0 flex-[999_1_560px] px-7 pt-6 pb-10"
        onSubmit={(event) => {
          event.preventDefault();
          const body = form.check();
          if (body) update.mutate({ params: { id: tenant.id }, body });
        }}
      >
        <Section title={t('profile.contact')}>
          <div className="grid max-w-[760px] gap-4 pt-4 sm:grid-cols-2">
            {update.error && <ErrorNotice error={update.error} className="sm:col-span-2" />}
            <TextField label={t('tenant.displayName')} {...text('displayName')} />
            <TextField label={t('contact.name')} optional {...text('contactName')} />
            <TextField
              code
              type="tel"
              label={t('contact.phone')}
              optional
              {...text('contactPhone')}
            />
            <TextField
              type="email"
              dir="ltr"
              label={t('contact.email')}
              optional
              {...text('contactEmail')}
            />
            <TextAreaField
              className="sm:col-span-2"
              label={t('profile.notes')}
              hint={t('profile.notesHint')}
              optional
              rows={4}
              disabled={!editable}
              value={draft.internalNotes}
              onChange={(event) => {
                setDraft({ ...draft, internalNotes: event.target.value });
              }}
            />
            <div className="flex items-center justify-between gap-4 sm:col-span-2">
              <span className="flex items-center gap-3 text-ink2">
                {t('profile.locale')}
                <Segmented
                  label={t('profile.locale')}
                  value={draft.defaultLocale === 'ar' ? 'ar' : 'fr'}
                  options={[
                    { value: 'fr', label: 'Français', lang: 'fr' },
                    { value: 'ar', label: 'العربية', lang: 'ar' },
                  ]}
                  onChange={(defaultLocale) => {
                    setDraft({ ...draft, defaultLocale });
                  }}
                />
              </span>
              {editable && (
                <Button type="submit" variant="primary" busy={update.isPending}>
                  {t('action.save')}
                </Button>
              )}
            </div>
          </div>
        </Section>
      </form>
      <aside className="min-w-0 flex-[1_1_390px] bg-desk px-7 pt-6 pb-10">
        <h2 className="text-name">{t('profile.access')}</h2>
        <p className="mt-1 mb-4 text-ink2">{t('profile.accessHint')}</p>
        <ul className="grid gap-2">
          {offered.map((action) => (
            <li key={action} className="bg-sheet p-4">
              <p className="text-ink2">{t(`lifecycle.${action}.text`)}</p>
              <Button
                className="mt-3"
                variant={action === 'REACTIVATE' ? 'outline' : 'danger'}
                onClick={() => {
                  setConfirming(action);
                }}
              >
                {t(`lifecycle.${action}`)}
              </Button>
            </li>
          ))}
        </ul>
      </aside>
      {confirming && (
        <ReasonDialog
          title={t('lifecycle.confirm', {
            action: t(`lifecycle.${confirming}`),
            name: tenant.displayName,
          })}
          text={t(`lifecycle.${confirming}.text`)}
          confirm={t(`lifecycle.${confirming}`)}
          danger={confirming !== 'REACTIVATE'}
          busy={actions[confirming].isPending}
          error={actions[confirming].error}
          onClose={() => {
            setConfirming(null);
          }}
          onConfirm={(reason) => {
            actions[confirming].mutate({
              params: { id: tenant.id },
              body: { reason, version: tenant.version },
            });
          }}
        />
      )}
    </div>
  );
}
