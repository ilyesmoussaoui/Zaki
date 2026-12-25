import { ApiError } from '@zaki/contracts';
import { ErrorNotice, Notice, PasswordField, TextField, textLink, useFormCheck } from '@zaki/ui';
import { useState } from 'react';
import { Link } from 'wouter';
import { LanguageChoice } from '../language.js';
import { Big, Screen } from '../ui/kit.js';
import { session, useAction, type Me } from './api.js';
import { useT } from './messages.js';
import { rememberOwner } from './place.js';

/** The office keeps the company's code under the same key. */
const TENANT_KEY = 'zaki.tenant';

export function LoginScreen({ onEnter }: { onEnter: (me: Me) => void }) {
  const t = useT();
  const [tenant, setTenant] = useState(() => localStorage.getItem(TENANT_KEY) ?? '');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const form = useFormCheck(session.login.body, { tenant, username, password });
  const login = useAction(session.login, {
    onDone: (me) => {
      localStorage.setItem(TENANT_KEY, me.tenant.slug);
      onEnter(me);
    },
  });
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        const body = form.check();
        if (body) login.mutate({ body });
      }}
    >
      <Screen
        title={t('login.title')}
        below={t('login.below')}
        end={<LanguageChoice />}
        footer={
          <Big type="submit" busy={login.isPending}>
            {t('login.enter')}
          </Big>
        }
      >
        <div className="grid gap-5 p-4">
          {login.error && <Refused error={login.error} />}
          <TextField
            label={t('login.tenant')}
            dir="ltr"
            name="organization"
            autoComplete="organization"
            autoCapitalize="none"
            autoCorrect="off"
            value={tenant}
            error={form.errors.tenant}
            onChange={(event) => {
              setTenant(event.target.value.trim().toLowerCase());
            }}
          />
          <TextField
            label={t('login.username')}
            dir="ltr"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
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
          <p className="border-t border-rule2 pt-4">
            <Link
              href="/"
              className={`${textLink} inline-block py-2`}
              onClick={() => {
                rememberOwner(false);
              }}
            >
              {t('login.driver')}
            </Link>
          </p>
        </div>
      </Screen>
    </form>
  );
}

function Refused({ error }: { error: Error }) {
  const t = useT();
  const wait = error instanceof ApiError ? error.problem.params?.retryAfterSeconds : undefined;
  return typeof wait === 'number' ? (
    <Notice tone="bad">{t('login.locked', { count: Math.max(1, Math.ceil(wait / 60)) })}</Notice>
  ) : (
    <ErrorNotice error={error} />
  );
}
