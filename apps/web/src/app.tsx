import type { Locale } from '@zaki/i18n';
import {
  ErrorNotice,
  LinkProvider,
  LoadingLine,
  LocaleProvider,
  ShortcutProvider,
  ToastProvider,
  type LinkProps,
} from '@zaki/ui';
import { createQueryClient } from '@zaki/ui/data';
import { QueryClientProvider } from '@tanstack/react-query';
import { useCallback, useEffect, useState } from 'react';
import { Link as RouterLink } from 'wouter';
import { storedLocale, storeLocale } from './language.js';
import { ActivationScreen } from './server/activation.js';
import { useInstallation } from './server/installation.js';
import { LoginScreen } from './screens/login.js';
import { NewPasswordScreen } from './screens/new-password.js';
import { ME_KEY, SessionProvider, useMeQuery, useRightsQuery } from './session.js';
import { Shell } from './shell/shell.js';

const AppLink = (props: LinkProps) => <RouterLink {...props} />;

export function App() {
  const [locale, setLocale] = useState(storedLocale);
  const [client] = useState(() => {
    const created = createQueryClient(() => {
      created.setQueryData(ME_KEY, null);
    });
    return created;
  });
  const changeLocale = useCallback((next: Locale) => {
    storeLocale(next);
    setLocale(next);
  }, []);
  return (
    <QueryClientProvider client={client}>
      <LocaleProvider locale={locale} onChange={changeLocale}>
        <LinkProvider component={AppLink}>
          <ShortcutProvider>
            <ToastProvider>
              <Gatekeeper onLocale={changeLocale} />
            </ToastProvider>
          </ShortcutProvider>
        </LinkProvider>
      </LocaleProvider>
    </QueryClientProvider>
  );
}

/** Nobody, then a first password, then the ERP with this company's rights. */
function Gatekeeper({ onLocale }: { onLocale: (locale: Locale) => void }) {
  const { data: installation } = useInstallation();
  const query = useMeQuery();
  const me = query.data;
  const ready = Boolean(me) && !me?.user.mustChangePassword;
  const rights = useRightsQuery(ready);

  // Each person finds their own language, whoever used this computer before.
  const personal = me?.user.locale;
  useEffect(() => {
    if (personal) onLocale(personal);
  }, [personal, onLocale]);

  const error = query.error ?? (ready ? rights.error : null);
  if (installation && installation.state !== 'READY') {
    return <ActivationScreen installation={installation} />;
  }
  if (me === null) return <LoginScreen company={installation?.company ?? null} />;
  if (me?.user.mustChangePassword) return <NewPasswordScreen me={me} />;
  if (me && rights.data) {
    return (
      <SessionProvider key={me.user.id} me={me} rights={rights.data}>
        <Shell />
      </SessionProvider>
    );
  }
  if (error) {
    return (
      <div className="mx-auto max-w-[560px] p-8">
        <ErrorNotice
          error={error}
          onRetry={() => void (query.error ? query.refetch() : rights.refetch())}
        />
      </div>
    );
  }
  return <LoadingLine active />;
}
