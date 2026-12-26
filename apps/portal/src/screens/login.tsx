import { ApiError } from '@zaki/contracts';
import {
  Button,
  LoadingLine,
  Notice,
  PasswordField,
  TextField,
  textLink,
  useFormCheck,
} from '@zaki/ui';
import { useState } from 'react';
import { useLocation } from 'wouter';
import { session, useAction, useApi, type Me } from '../api.js';
import { useNamed } from '../language.js';
import { useT } from '../messages.js';
import { forgetPlace, type Place } from '../place.js';
import { Door } from '../ui/door.js';
import { isCode, Refusal } from '../ui/kit.js';
import { FindScreen } from './find.js';

export function LoginScreen({
  place,
  signedInAt,
  onEnter,
}: {
  place: Place;
  /** Another wholesaler this person is signed in to. One session at a time on a device. */
  signedInAt?: Me['supplier'] | undefined;
  onEnter: (me: Me) => void;
}) {
  const t = useT();
  const named = useNamed();
  const [, navigate] = useLocation();
  const front = useApi(session.front, { query: place });
  const [login, setLogin] = useState('');
  const [password, setPassword] = useState('');
  const form = useFormCheck(session.login.body, { ...place, login, password });
  const enter = useAction(session.login, { onDone: onEnter });

  if (isCode(front.error, 'resource.not_found') || isCode(front.error, 'request.invalid')) {
    return <FindScreen isUnknown />;
  }
  if (front.error) {
    return (
      <Door>
        <Refusal error={front.error} onRetry={() => void front.refetch()} />
      </Door>
    );
  }
  if (!front.data) return <LoadingLine active />;
  return (
    <Door front={front.data} place={place}>
      <form
        noValidate
        className="grid gap-5"
        onSubmit={(event) => {
          event.preventDefault();
          const body = form.check();
          if (body) enter.mutate({ body });
        }}
      >
        <div>
          <h2 className="text-title">{t('login.title')}</h2>
          <p className="mt-1 text-ink2">{t('login.below')}</p>
        </div>
        {signedInAt && (
          <Notice tone="warn">
            {t('login.other', { supplier: named(signedInAt.name, signedInAt.nameAr) })}
          </Notice>
        )}
        {enter.error && <Refused error={enter.error} />}
        <TextField
          label={t('login.who')}
          dir="ltr"
          name="username"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          value={login}
          error={form.errors.login}
          onChange={(event) => {
            setLogin(event.target.value);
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
        <Button
          type="submit"
          variant="primary"
          busy={enter.isPending}
          className="h-(--touch) text-portal-lg"
        >
          {t('login.enter')}
        </Button>
        <div className="border-t border-rule pt-4 text-ink2">
          <p>{t('login.forgotten', { supplier: named(front.data.name, front.data.nameAr) })}</p>
          <button
            type="button"
            className={`${textLink} mt-1 py-2`}
            onClick={() => {
              forgetPlace();
              navigate('/');
            }}
          >
            {t('find.other')}
          </button>
        </div>
      </form>
    </Door>
  );
}

function Refused({ error }: { error: Error }) {
  const t = useT();
  const wait = error instanceof ApiError ? error.problem.params?.retryAfterSeconds : undefined;
  return typeof wait === 'number' ? (
    <Notice tone="bad">{t('login.locked', { count: Math.max(1, Math.ceil(wait / 60)) })}</Notice>
  ) : (
    <Refusal error={error} />
  );
}
