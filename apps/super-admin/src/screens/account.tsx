import { platform } from '@zaki/contracts';
import {
  Button,
  ErrorNotice,
  Facts,
  PageHead,
  PasswordField,
  Section,
  TextField,
  useFormCheck,
  useServerFieldErrors,
  useToast,
} from '@zaki/ui';
import { useState } from 'react';
import { useAction } from '../api.js';
import { useT } from '../messages.js';
import { useMe } from '../session.js';

export function AccountScreen() {
  const t = useT();
  const me = useMe();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [totp, setTotp] = useState('');
  const form = useFormCheck(platform.platformSession.changePassword.body, { current, next, totp });
  const change = useAction(platform.platformSession.changePassword, {
    onDone: () => {
      setCurrent('');
      setNext('');
      setTotp('');
      form.restart();
      toast(t('account.changed'));
    },
  });
  const errors = { ...useServerFieldErrors(change.error), ...form.errors };
  return (
    <div className="px-7 pt-6 pb-10">
      <PageHead title={me.fullName} />
      <div className="mt-5 grid max-w-[900px] gap-x-12 md:grid-cols-2">
        <Section title={t('nav.account')}>
          <Facts
            items={[
              { label: t('login.email'), value: <bdi>{me.email}</bdi> },
              { label: t('team.role'), value: t(`role.${me.role}`) },
            ]}
          />
        </Section>
        <Section title={t('field.password')} hint={t('account.hint')}>
          <form
            noValidate
            className="grid gap-5 pt-4"
            onSubmit={(event) => {
              event.preventDefault();
              const body = form.check();
              if (body) change.mutate({ body });
            }}
          >
            {change.error && <ErrorNotice error={change.error} />}
            <PasswordField
              label={t('account.current')}
              autoComplete="current-password"
              value={current}
              error={errors.current}
              onChange={(event) => {
                setCurrent(event.target.value);
              }}
            />
            <PasswordField
              label={t('login.newPassword')}
              hint={t('login.newPasswordHint')}
              autoComplete="new-password"
              value={next}
              error={errors.next}
              onChange={(event) => {
                setNext(event.target.value);
              }}
            />
            <TextField
              code
              label={t('login.code')}
              hint={t('steps.codeHint')}
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              value={totp}
              error={errors.totp}
              onChange={(event) => {
                setTotp(event.target.value.replace(/\D/g, ''));
              }}
            />
            <Button
              type="submit"
              variant="primary"
              className="justify-self-start"
              busy={change.isPending}
            >
              {t('account.change')}
            </Button>
          </form>
        </Section>
      </div>
    </div>
  );
}
