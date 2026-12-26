import { QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Locale } from '@zaki/i18n';
import { LoadingLine, LocaleProvider, ShortcutProvider, ToastProvider, useLocale } from '@zaki/ui';
import { createQueryClient, keyOf } from '@zaki/ui/data';
import { useCallback, useEffect, useState } from 'react';
import { Redirect, Router, useLocation } from 'wouter';
import { call, session, type Me } from './api.js';
import { CartProvider } from './cart.js';
import { firstLocale, storeLocale } from './language.js';
import { MeContext } from './me.js';
import {
  BASE,
  INVITATION,
  isSamePlace,
  PAGES,
  placeOf,
  rememberedPlace,
  rememberPlace,
} from './place.js';
import { FindScreen } from './screens/find.js';
import { InvitationScreen } from './screens/invitation.js';
import { LoginScreen } from './screens/login.js';
import { Pages } from './shell.js';
import { Door } from './ui/door.js';
import { isCode, Refusal } from './ui/kit.js';

const ME_KEY = keyOf(session.me, {});

export function App() {
  const [locale, setLocale] = useState(firstLocale);
  const change = useCallback((next: Locale) => {
    storeLocale(next);
    setLocale(next);
  }, []);
  const [client] = useState(() => {
    const made = createQueryClient(() => {
      made.setQueryData(ME_KEY, null);
    });
    return made;
  });
  return (
    <LocaleProvider locale={locale} onChange={change}>
      <ToastProvider className="bottom-36 lg:bottom-10">
        <QueryClientProvider client={client}>
          <ShortcutProvider>
            <Router base={BASE}>
              <Portal />
            </Router>
          </ShortcutProvider>
        </QueryClientProvider>
      </ToastProvider>
    </LocaleProvider>
  );
}

function Portal() {
  const client = useQueryClient();
  const { locale, setLocale } = useLocale();
  const [path, navigate] = useLocation();
  const token = path === INVITATION ? window.location.hash.slice(1) : '';
  const me = useQuery<Me | null>({
    queryKey: ME_KEY,
    queryFn: async () => {
      try {
        return await call(session.me, {});
      } catch (error) {
        if (isCode(error, 'auth.unauthenticated')) return null;
        throw error;
      }
    },
    // The wholesaler may open or close ordering during the day.
    staleTime: 60_000,
    enabled: token === '',
  });
  const supplier = me.data?.supplier;
  useEffect(() => {
    if (supplier) rememberPlace(supplier);
  }, [supplier]);

  const enter = (next: Me) => {
    // Nothing the previous person saw may show for a moment.
    client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== ME_KEY[0] });
    client.setQueryData(ME_KEY, next);
    if (next.locale !== locale) setLocale(next.locale);
    navigate(PAGES.shelf, { replace: true });
  };

  if (token) return <InvitationScreen key={token} token={token} onEnter={enter} />;
  const link = path === INVITATION ? null : placeOf(path);
  if (me.data) {
    if (link && !isSamePlace(link, me.data.supplier)) {
      return <LoginScreen key={path} place={link} signedInAt={me.data.supplier} onEnter={enter} />;
    }
    if (!path.startsWith(PAGES.shelf) || link) return <Redirect to={PAGES.shelf} replace />;
    return (
      <MeContext value={me.data}>
        <CartProvider key={`${me.data.supplier.tenant}/${me.data.login}`} me={me.data}>
          <Pages />
        </CartProvider>
      </MeContext>
    );
  }
  if (me.data === null) {
    const place = link ?? rememberedPlace();
    if (!place) return <FindScreen />;
    return (
      <LoginScreen key={`${place.tenant}/${place.company ?? ''}`} place={place} onEnter={enter} />
    );
  }
  return me.error ? (
    <Door>
      <Refusal error={me.error} onRetry={() => void me.refetch()} />
    </Door>
  ) : (
    <LoadingLine active />
  );
}
