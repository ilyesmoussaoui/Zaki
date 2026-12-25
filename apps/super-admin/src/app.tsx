import { platform } from '@zaki/contracts';
import { isLocale, type Locale } from '@zaki/i18n';
import {
  Button,
  ErrorNotice,
  Link,
  LinkProvider,
  LoadingLine,
  LocaleProvider,
  ShortcutProvider,
  ToastProvider,
  cx,
  useLocale,
  type LinkProps,
} from '@zaki/ui';
import { createQueryClient } from '@zaki/ui/data';
import { QueryClientProvider } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Link as RouterLink, Redirect, Route, Router, Switch, useLocation } from 'wouter';
import { can, useAction } from './api.js';
import { LanguageSwitch } from './language-switch.js';
import { useT } from './messages.js';
import { AuditScreen } from './screens/audit.js';
import { LoginScreen } from './screens/login.js';
import { NewTenantScreen } from './screens/new-tenant.js';
import { AccountScreen } from './screens/account.js';
import { PlansScreen } from './screens/plans.js';
import { PresetsScreen } from './screens/presets.js';
import { RulesetScreen } from './screens/ruleset.js';
import { RulesetsScreen } from './screens/rulesets.js';
import { TeamScreen } from './screens/team.js';
import { TenantScreen } from './screens/tenant/tenant.js';
import { TenantsScreen } from './screens/tenants.js';
import { MeProvider, SESSION_KEY, useMe, useSession } from './session.js';

const LOCALE_KEY = 'zaki.console.locale';
const storedLocale = (): Locale => {
  const stored = localStorage.getItem(LOCALE_KEY);
  return isLocale(stored) ? stored : 'fr';
};

const AppLink = (props: LinkProps) => <RouterLink {...props} />;

export function App() {
  const [locale, setLocale] = useState(storedLocale);
  const [client] = useState(() => {
    const created = createQueryClient(() => {
      created.setQueryData(SESSION_KEY, null);
    });
    return created;
  });
  const changeLocale = (next: Locale) => {
    localStorage.setItem(LOCALE_KEY, next);
    setLocale(next);
  };
  return (
    <QueryClientProvider client={client}>
      <LocaleProvider locale={locale} onChange={changeLocale}>
        <Router base="/super-admin">
          <LinkProvider component={AppLink}>
            <ShortcutProvider>
              <ToastProvider>
                <Gatekeeper />
              </ToastProvider>
            </ShortcutProvider>
          </LinkProvider>
        </Router>
      </LocaleProvider>
    </QueryClientProvider>
  );
}

function Gatekeeper() {
  const session = useSession();
  if (session.data) {
    return (
      <MeProvider value={session.data}>
        <Shell>
          <Screens />
        </Shell>
      </MeProvider>
    );
  }
  if (session.data === null) return <LoginScreen />;
  if (session.error) {
    return (
      <div className="mx-auto max-w-[560px] p-8">
        <ErrorNotice error={session.error} onRetry={() => void session.refetch()} />
      </div>
    );
  }
  return <LoadingLine active />;
}

function Screens() {
  const me = useMe();
  return (
    <Switch>
      <Route path="/">
        <Redirect to="/tenants" replace />
      </Route>
      <Route path="/tenants" component={TenantsScreen} />
      {can(me, platform.tenants.create) && (
        <Route path="/tenants/new" component={NewTenantScreen} />
      )}
      <Route path="/tenants/:id/:tab?">
        {({ id, tab }) => <TenantScreen key={id} id={id} tab={tab ?? 'modules'} />}
      </Route>
      <Route path="/presets" component={PresetsScreen} />
      <Route path="/plans" component={PlansScreen} />
      <Route path="/account" component={AccountScreen} />
      <Route path="/rulesets" component={RulesetsScreen} />
      <Route path="/rulesets/:id">{({ id }) => <RulesetScreen key={id} id={id} />}</Route>
      {can(me, platform.platformUsers.list) && <Route path="/team" component={TeamScreen} />}
      {can(me, platform.platformAudit.list) && <Route path="/audit" component={AuditScreen} />}
      <Route>
        <NotFound />
      </Route>
    </Switch>
  );
}

function NotFound() {
  const t = useT();
  return (
    <div className="p-7">
      <h1 className="text-title">{t('notFound.title')}</h1>
      <p className="mt-2 text-ink2">{t('notFound.text')}</p>
    </div>
  );
}

function Shell({ children }: { children: ReactNode }) {
  const t = useT();
  const me = useMe();
  const { locale, setLocale } = useLocale();
  const [location] = useLocation();
  const logout = useAction(platform.platformSession.logout, {
    onDone: () => {
      // A full reload drops every cached answer of the previous administrator.
      window.location.assign('/super-admin/');
    },
  });
  const items = [
    { href: '/tenants', label: t('nav.tenants'), shown: true },
    { href: '/presets', label: t('nav.presets'), shown: true },
    { href: '/plans', label: t('nav.plans'), shown: true },
    { href: '/rulesets', label: t('nav.rulesets'), shown: true },
    { href: '/team', label: t('nav.team'), shown: can(me, platform.platformUsers.list) },
    { href: '/audit', label: t('nav.audit'), shown: can(me, platform.platformAudit.list) },
  ].filter((item) => item.shown);

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="on-dark flex flex-wrap items-center gap-x-6 gap-y-1 bg-ink px-7 py-2 text-sheet">
        <span className="text-[18px] font-semibold">{t('app.name')}</span>
        <nav aria-label={t('nav.label')} className="flex flex-wrap gap-x-6">
          {items.map((item) => {
            const active = location.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  'py-1.5',
                  active
                    ? 'font-semibold shadow-[0_2px_var(--sheet)]'
                    : 'text-rule hover:text-sheet',
                )}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
        <div className="ms-auto flex items-center gap-4">
          <Link
            href="/account"
            aria-current={location === '/account' ? 'page' : undefined}
            className="text-rule underline-offset-3 hover:underline"
          >
            {t('nav.signedInAs', { name: me.fullName, role: t(`role.${me.role}`) })}
          </Link>
          <LanguageSwitch locale={locale} onChange={setLocale} />
          <Button
            variant="quiet"
            className="px-0! text-body! font-normal! text-rule! hover:text-sheet!"
            busy={logout.isPending}
            onClick={() => {
              logout.mutate({});
            }}
          >
            {t('action.logout')}
          </Button>
        </div>
      </header>
      <main className="flex min-h-0 flex-1 flex-col">{children}</main>
    </div>
  );
}
