import { Button, ErrorNotice, PasswordField, useFormCheck, useServerFieldErrors } from '@zaki/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useAction, session, type Me } from '../api.js';
import { useT } from '../messages.js';
import { ME_KEY } from '../session.js';
import { Liasse } from './liasse.js';

/** The temporary password was heard by someone else, so it opens this screen and nothing more. */
export function NewPasswordScreen({ me }: { me: Me }) {
  const t = useT();
  const client = useQueryClient();
  return (
    <Liasse>
      <h1 className="text-title">{t('newPassword.title')}</h1>
      <p className="mt-2 mb-5 text-ink2">{t('newPassword.hint', { name: me.user.fullName })}</p>
      <PasswordForm
        currentLabel={t('newPassword.temporary')}
        submit={t('newPassword.save')}
        onDone={() => void client.invalidateQueries({ queryKey: ME_KEY })}
      />
    </Liasse>
  );
}

export function PasswordForm({
  currentLabel,
  submit,
  onDone,
}: {
  currentLabel: string;
  submit: string;
  onDone: () => void;
}) {
  const t = useT();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const form = useFormCheck(session.changePassword.body, { current, next });
  const change = useAction(session.changePassword, {
    onDone: () => {
      setCurrent('');
      setNext('');
      form.restart();
      onDone();
    },
  });
  const errors = { ...useServerFieldErrors(change.error), ...form.errors };
  return (
    <form
      noValidate
      className="grid gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        const body = form.check();
        if (body) change.mutate({ body });
      }}
    >
      {change.error && <ErrorNotice error={change.error} />}
      <PasswordField
        label={currentLabel}
        name="current-password"
        autoComplete="current-password"
        value={current}
        error={errors.current}
        onChange={(event) => {
          setCurrent(event.target.value);
        }}
      />
      <PasswordField
        label={t('newPassword.next')}
        hint={t('newPassword.rule')}
        name="new-password"
        autoComplete="new-password"
        value={next}
        error={errors.next}
        onChange={(event) => {
          setNext(event.target.value);
        }}
      />
      <Button
        type="submit"
        variant="primary"
        className="h-12! justify-self-start"
        busy={change.isPending}
      >
        {submit}
      </Button>
    </form>
  );
}
