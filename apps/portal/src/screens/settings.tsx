import {
  Button,
  Facts,
  PasswordField,
  problemOf,
  Section,
  useServerFieldErrors,
  useToast,
} from '@zaki/ui';
import { useState } from 'react';
import { session, useAction } from '../api.js';
import { useLogout, useMe } from '../me.js';
import { useT } from '../messages.js';
import { CallSupplier, Name, Refusal, Sheet } from '../ui/kit.js';
import { useNewPassword } from '../ui/new-password.js';

export function SettingsScreen() {
  const t = useT();
  const { fullName, login, client, supplier } = useMe();
  const logout = useLogout();
  // A new form after each change, so no password stays on the screen.
  const [round, setRound] = useState(0);
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Sheet className="px-4 py-5">
        <h1 className="mb-5 text-title">{t('settings.title')}</h1>
        <Section title={t('settings.you')}>
          <Facts
            items={[
              { label: t('person.name'), value: <bdi>{fullName}</bdi> },
              { label: t('settings.login'), value: <span className="figure">{login}</span> },
              { label: t('settings.client'), value: <Name of={client} /> },
              {
                label: t('settings.supplier'),
                value: (
                  <>
                    <Name of={supplier} className="block" />
                    <CallSupplier phone={supplier.phone} className="text-carbon" />
                  </>
                ),
              },
            ]}
          />
        </Section>
        {logout.error && <Refusal error={logout.error} className="mb-3" />}
        <Button
          className="h-(--touch)"
          busy={logout.isPending}
          onClick={() => {
            logout.mutate({});
          }}
        >
          {t('action.logout')}
        </Button>
      </Sheet>
      <Sheet className="px-4 py-5">
        <PasswordForm
          key={round}
          onDone={() => {
            setRound(round + 1);
          }}
        />
      </Sheet>
    </div>
  );
}

function PasswordForm({ onDone }: { onDone: () => void }) {
  const t = useT();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [isTried, setTried] = useState(false);
  const change = useAction(session.changePassword, {
    onDone: () => {
      toast(t('settings.saved'));
      onDone();
    },
  });
  const chosen = useNewPassword('next', change.error);
  const refused = useServerFieldErrors(change.error);
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        setTried(true);
        const next = chosen.check();
        if (next !== null && current !== '') change.mutate({ body: { current, next } });
      }}
    >
      <Section title={t('settings.password')} hint={t('settings.others')}>
        <div className="grid max-w-[400px] gap-4 pt-4">
          {change.error && !problemOf(change.error).fields && <Refusal error={change.error} />}
          <PasswordField
            label={t('settings.current')}
            name="current-password"
            autoComplete="current-password"
            value={current}
            error={isTried && current === '' ? t('field.required') : refused['current']}
            onChange={(event) => {
              setCurrent(event.target.value);
            }}
          />
          <PasswordField
            label={t('settings.next')}
            hint={t('invite.hint')}
            name="new-password"
            autoComplete="new-password"
            value={chosen.password}
            error={chosen.error}
            onChange={(event) => {
              chosen.setPassword(event.target.value);
            }}
          />
          <PasswordField
            label={t('invite.again')}
            name="new-password-again"
            autoComplete="new-password"
            value={chosen.again}
            error={chosen.errorAgain}
            onChange={(event) => {
              chosen.setAgain(event.target.value);
            }}
          />
          <Button
            type="submit"
            variant="primary"
            className="h-(--touch) justify-self-start"
            busy={change.isPending}
          >
            {t('settings.save')}
          </Button>
        </div>
      </Section>
    </form>
  );
}
