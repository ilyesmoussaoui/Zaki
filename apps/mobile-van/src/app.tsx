import { type Locale } from '@zaki/i18n';
import { LocaleProvider, ToastProvider } from '@zaki/ui';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { Redirect, Route, Router, Switch } from 'wouter';
import { DayProvider, homeOf, useLive, useVan } from './day.js';
import type { IdentityRow, VanDatabase } from './engine/index.js';
import { storedLocale, storeLocale } from './language.js';
import { isOwnerPhone, OWNER_PATH } from './owner/place.js';
import { ClientScreen } from './screens/client.js';
import { ClosingScreen, DayClosingScreen, ReturnedScreen } from './screens/closing.js';
import { CollectScreen } from './screens/collect.js';
import { DoneScreen } from './screens/done.js';
import { EnrolScreen } from './screens/enrol.js';
import { ExpenseScreen } from './screens/expense.js';
import { DocumentScreen, JournalScreen } from './screens/journal.js';
import { LoadScreen, NoTourScreen } from './screens/load.js';
import { ClientsScreen, RouteScreen } from './screens/route.js';
import { SaleScreen } from './screens/sale.js';
import { SettingsScreen } from './screens/settings.js';
import { StockScreen } from './screens/stock.js';
import { TakeBackScreen } from './screens/take-back.js';
import { UnlockScreen } from './screens/unlock.js';
import { createVan } from './van.js';

/** The owner's board. A driver's phone never loads it. */
const OwnerApp = lazy(async () => ({ default: (await import('./owner/app.js')).OwnerApp }));

/** A phone left on a counter locks itself. */
const LOCK_AFTER_MS = 10 * 60_000;

export function App({ db }: { db: VanDatabase }) {
  const [locale, setLocale] = useState<Locale>(storedLocale);
  return (
    <LocaleProvider
      locale={locale}
      onChange={(next) => {
        storeLocale(next);
        setLocale(next);
      }}
    >
      <ToastProvider className="inset-x-4! top-auto! bottom-24! justify-items-stretch!">
        <Router base={import.meta.env.BASE_URL.replace(/\/$/, '')}>
          <Switch>
            <Route path={`${OWNER_PATH}/*?`}>
              <Suspense>
                <OwnerApp />
              </Suspense>
            </Route>
            <Route>
              <Device db={db} />
            </Route>
          </Switch>
        </Router>
      </ToastProvider>
    </LocaleProvider>
  );
}

function Device({ db }: { db: VanDatabase }) {
  const identity = useLive(async () => (await db.identity.get('identity')) ?? null, 'identity');
  if (identity === undefined) return null;
  // Opened from the home screen, which always starts at the same address.
  if (!identity && isOwnerPhone()) return <Redirect to={OWNER_PATH} replace />;
  // Its clock and last contact change all day. Only another enrolment makes another device.
  return identity ? (
    <Unlocked key={identity.nodeId} db={db} identity={identity} />
  ) : (
    <EnrolScreen db={db} />
  );
}

function Unlocked({ db, identity }: { db: VanDatabase; identity: IdentityRow }) {
  const [van] = useState(() => createVan(db, identity));
  const [locked, setLocked] = useState(true);
  const lock = useCallback(() => {
    setLocked(true);
  }, []);
  // Sales made before the lock still leave while it is on.
  useEffect(() => van.start(), [van]);
  useEffect(() => {
    if (locked) return;
    let timer = setTimeout(lock, LOCK_AFTER_MS);
    const touched = () => {
      clearTimeout(timer);
      timer = setTimeout(lock, LOCK_AFTER_MS);
    };
    window.addEventListener('pointerdown', touched);
    window.addEventListener('keydown', touched);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pointerdown', touched);
      window.removeEventListener('keydown', touched);
    };
  }, [locked, lock]);
  if (locked) {
    return (
      <UnlockScreen
        identity={identity}
        onUnlock={() => {
          setLocked(false);
        }}
      />
    );
  }
  return (
    <DayProvider van={van}>
      <Screens onLock={lock} />
    </DayProvider>
  );
}

function Home() {
  const { day } = useVan();
  switch (homeOf(day.state, day.sections.tour)) {
    case 'ROUTE':
      return <RouteScreen />;
    case 'RETURNED':
      return <ReturnedScreen />;
    case 'LOAD':
      return <LoadScreen />;
    case 'NONE':
      return <NoTourScreen />;
  }
}

function Screens({ onLock }: { onLock: () => void }) {
  const { day } = useVan();
  const isOpen = day.state?.phase === 'OPEN';
  return (
    <Switch>
      <Route path="/">
        <Home />
      </Route>
      <Route path="/documents">
        <JournalScreen />
      </Route>
      <Route path="/documents/:id">{({ id }) => <DocumentScreen id={id} />}</Route>
      <Route path="/reglages">
        <SettingsScreen onLock={onLock} />
      </Route>
      <Route path="/client/:id">{({ id }) => <ClientScreen id={id} />}</Route>
      {isOpen && (
        <Switch>
          <Route path="/clients">
            <ClientsScreen />
          </Route>
          <Route path="/client/:id/vente">{({ id }) => <SaleScreen id={id} />}</Route>
          <Route path="/client/:id/dette">{({ id }) => <CollectScreen id={id} />}</Route>
          <Route path="/client/:id/reprise">{({ id }) => <TakeBackScreen id={id} />}</Route>
          <Route path="/client/:id/fait/:documentId">
            {({ id, documentId }) => <DoneScreen id={id} documentId={documentId} />}
          </Route>
          <Route path="/stock">
            <StockScreen />
          </Route>
          <Route path="/depense">
            <ExpenseScreen />
          </Route>
          <Route path="/caisse">
            <DayClosingScreen />
          </Route>
          <Route path="/cloture">
            <ClosingScreen />
          </Route>
          <Redirect to="/" replace />
        </Switch>
      )}
      <Redirect to="/" replace />
    </Switch>
  );
}
