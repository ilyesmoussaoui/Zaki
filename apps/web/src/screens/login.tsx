import { ApiError } from '@zaki/contracts';
import { Button, ErrorNotice, Notice, PasswordField, TextField, useFormCheck } from '@zaki/ui';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useAction, session } from '../api.js';
import { useT } from '../messages.js';
import { ME_KEY } from '../session.js';
import { Liasse } from './liasse.js';

const TENANT_KEY = 'zaki.tenant';

/** On a customer's own server the company is known, so nobody types its code. */
export function LoginScreen({ company }: { company: { slug: string; name: string } | null }) {
  const t = useT();
  const client = useQueryClient();
  const [typed, setTenant] = useState(() => localStorage.getItem(TENANT_KEY) ?? '');
  const [known, setKnown] = useState(typed !== '');
  const tenant = company?.slug ?? typed;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const form = useFormCheck(session.login.body, { tenant, username, password });
  const login = useAction(session.login, {
    onDone: (me) => {
      localStorage.setItem(TENANT_KEY, me.tenant.slug);
      // Whatever the previous person had on screen is gone before the next one enters.
      // The query of `me` itself stays: the screen above is listening to it.
      client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== ME_KEY[0] });
      client.setQueryData(ME_KEY, me);
    },
  });

  return (
    <Liasse>
      <form
        noValidate
        className="grid gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          const body = form.check();
          if (body) login.mutate({ body });
        }}
      >
        <h1 className="text-title">{t('login.title')}</h1>
        {login.error && <LoginError error={login.error} />}
        {company ? (
          <p className="border-y border-rule py-2.5 text-lead font-semibold">
            <bdi>{company.name}</bdi>
          </p>
        ) : known ? (
          <p className="flex items-baseline justify-between gap-4 border-y border-rule py-2.5">
            <span>
              <span className="text-ink2">{t('login.tenant')}</span>{' '}
              <bdi className="font-semibold">{tenant}</bdi>
            </span>
            <Button
              variant="quiet"
              className="h-auto! px-0! text-body!"
              onClick={() => {
                setKnown(false);
                setTenant('');
              }}
            >
              {t('login.otherTenant')}
            </Button>
          </p>
        ) : (
          <TextField
            label={t('login.tenant')}
            hint={t('login.tenantHint')}
            dir="ltr"
            name="organization"
            autoComplete="organization"
            autoCapitalize="none"
            autoFocus
            spellCheck={false}
            value={tenant}
            error={form.errors.tenant}
            onChange={(event) => {
              setTenant(event.target.value.trim().toLowerCase());
            }}
          />
        )}
        <TextField
          label={t('person.username')}
          dir="ltr"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          autoFocus={known || company !== null}
          spellCheck={false}
          value={username}
          error={form.errors.username}
          onChange={(event) => {
            setUsername(event.target.value);
          }}
        />
        <PasswordField
          label={t('field.password')}
          name="password"
          autoComplete="current-password"
          value={password}
          error={form.errors.password}
          onChange={(event) => {
            setPassword(event.target.value);
          }}
        />
        <Button type="submit" variant="primary" className="h-12!" busy={login.isPending}>
          {t('login.enter')}
        </Button>
        <p className="text-label text-ink2">{t('login.forgotten')}</p>
      </form>
    </Liasse>
  );
}

function LoginError({ error }: { error: Error }) {
  const t = useT();
  const wait = error instanceof ApiError ? error.problem.params?.retryAfterSeconds : undefined;
  if (typeof wait !== 'number') return <ErrorNotice error={error} />;
  return (
    <Notice tone="bad">{t('login.locked', { count: Math.max(1, Math.ceil(wait / 60)) })}</Notice>
  );
}
