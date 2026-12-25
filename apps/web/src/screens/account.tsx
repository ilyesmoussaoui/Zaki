import {
  Button,
  ErrorNotice,
  Facts,
  PasswordField,
  Section,
  useFormCheck,
  useServerFieldErrors,
  useToast,
} from '@zaki/ui';
import { useState } from 'react';
import { useAction, session } from '../api.js';
import { LanguageSwitch } from '../language.js';
import { useT } from '../messages.js';
import { useSession } from '../session.js';
import { PasswordForm } from './new-password.js';
import { SettingsSheet } from './settings-tabs.js';

export function AccountScreen() {
  const t = useT();
  const toast = useToast();
  const { me, can } = useSession();
  return (
    <SettingsSheet>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(320px,100%),1fr))] gap-x-12">
        <Section title={me.user.fullName}>
          <Facts
            items={[
              { label: t('person.username'), value: <bdi>{me.user.username}</bdi> },
              { label: t('login.tenant'), value: <bdi>{me.tenant.slug}</bdi> },
              {
                label: t('language.label'),
                value: <LanguageSwitch tone="light" save={!me.impersonation} />,
              },
            ]}
          />
        </Section>
        {can(session.changePassword) && (
          <Section title={t('field.password')} hint={t('account.passwordHint')}>
            <div className="pt-4">
              <PasswordForm
                currentLabel={t('account.currentPassword')}
                submit={t('account.changePassword')}
                onDone={() => {
                  toast(t('account.passwordChanged'));
                }}
              />
            </div>
          </Section>
        )}
        {can(session.setPin) && (
          <Section title={t('account.pin')} hint={t('account.pinHint')}>
            <PinForm />
          </Section>
        )}
      </div>
    </SettingsSheet>
  );
}

function PinForm() {
  const t = useT();
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');
  const form = useFormCheck(session.setPin.body, { password, pin });
  const save = useAction(session.setPin, {
    onDone: () => {
      setPassword('');
      setPin('');
      form.restart();
      toast(t('account.pinSaved'));
    },
  });
  const errors = { ...useServerFieldErrors(save.error), ...form.errors };
  return (
    <form
      noValidate
      className="grid gap-5 pt-4"
      onSubmit={(event) => {
        event.preventDefault();
        const body = form.check();
        if (body) save.mutate({ body });
      }}
    >
      {save.error && <ErrorNotice error={save.error} />}
      <PasswordField
        label={t('field.password')}
        name="pin-password"
        autoComplete="current-password"
        value={password}
        error={errors.password}
        onChange={(event) => {
          setPassword(event.target.value);
        }}
      />
      <PasswordField
        label={t('account.newPin')}
        name="pin"
        autoComplete="off"
        inputMode="numeric"
        maxLength={6}
        value={pin}
        error={errors.pin}
        onChange={(event) => {
          setPin(event.target.value.replace(/\D/g, ''));
        }}
      />
      <Button type="submit" className="justify-self-start" busy={save.isPending}>
        {t('account.savePin')}
      </Button>
    </form>
  );
}
