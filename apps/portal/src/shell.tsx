import { cx, Notice } from '@zaki/ui';
import { useEffect, type ReactNode } from 'react';
import { Link, Redirect, Route, Switch, useLocation } from 'wouter';
import { LanguageChoice } from './language.js';
import { useMe } from './me.js';
import { useT } from './messages.js';
import { PAGES } from './place.js';
import { AccountScreen } from './screens/account.js';
import { CartScreen } from './screens/cart.js';
import { OrderScreen } from './screens/order.js';
import { OrdersScreen } from './screens/orders.js';
import { SettingsScreen } from './screens/settings.js';
import { ShelfScreen } from './screens/shelf.js';
import { StatementScreen } from './screens/statement.js';
import { CallSupplier, Logo, Name } from './ui/kit.js';

export function Pages() {
  const { seesAccount } = useMe();
  const [path] = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [path]);
  return (
    <Frame>
      <Switch>
        <Route path={PAGES.shelf}>
          <ShelfScreen />
        </Route>
        <Route path={PAGES.cart}>
          <CartScreen />
        </Route>
        <Route path={PAGES.orders}>
          <OrdersScreen />
        </Route>
        <Route path={`${PAGES.orders}/:id`}>{({ id }) => <OrderScreen key={id} id={id} />}</Route>
        <Route path={PAGES.settings}>
          <SettingsScreen />
        </Route>
        {seesAccount && (
          <Route path={PAGES.account}>
            <AccountScreen />
          </Route>
        )}
        {seesAccount && (
          <Route path={PAGES.statement}>
            <StatementScreen />
          </Route>
        )}
        <Redirect to={PAGES.shelf} replace />
      </Switch>
    </Frame>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const t = useT();
  const { supplier, client, fullName, seesAccount, ordering } = useMe();
  const [path] = useLocation();
  const entries = [
    { href: PAGES.shelf, label: t('nav.shelf'), icon: 'shelf' as const },
    { href: PAGES.orders, label: t('nav.orders'), icon: 'orders' as const },
    ...(seesAccount
      ? [{ href: PAGES.account, label: t('nav.account'), icon: 'account' as const }]
      : []),
    { href: PAGES.settings, label: t('nav.settings'), icon: 'settings' as const },
  ];
  const isOpen = (href: string) =>
    href === PAGES.shelf ? path === href || path === PAGES.cart : path.startsWith(href);
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="on-dark bg-carbon-deep text-sheet print:hidden">
        <div className="mx-auto flex h-14 max-w-[1360px] items-center gap-3 px-4 lg:gap-8">
          <Link href={PAGES.shelf} className="flex min-w-0 items-center gap-2.5">
            <Logo front={supplier} place={supplier} size="bar" />
            <span className="truncate text-portal-lg font-semibold">
              <Name of={supplier} />
            </span>
          </Link>
          <nav aria-label={t('nav.label')} className="hidden h-full gap-1 lg:flex">
            {entries.map((entry) => (
              <Link
                key={entry.href}
                href={entry.href}
                aria-current={isOpen(entry.href) ? 'page' : undefined}
                className={cx(
                  'flex items-center px-3',
                  isOpen(entry.href)
                    ? 'font-semibold shadow-[inset_0_-3px_var(--bl)]'
                    : 'text-carbon-wash hover:text-sheet',
                )}
              >
                {entry.label}
              </Link>
            ))}
          </nav>
          <div className="ms-auto flex shrink-0 items-center gap-5">
            <p className="hidden text-end text-label leading-tight lg:block">
              <Name of={client} className="block font-semibold" />
              <bdi className="text-carbon-soft">{fullName}</bdi>
            </p>
            <LanguageChoice tone="dark" save />
          </div>
        </div>
      </header>
      {ordering.state !== 'OPEN' && (
        <Notice
          tone={ordering.state === 'BLOCKED' ? 'bad' : 'offline'}
          className="print:hidden lg:px-6"
          action={<CallSupplier phone={supplier.phone} />}
        >
          {t(`closed.${ordering.state}`)}
        </Notice>
      )}
      <main className="mx-auto w-full max-w-[1360px] flex-1 pb-24 lg:p-4 lg:pb-10 print:p-0">
        {children}
      </main>
      <nav
        aria-label={t('nav.label')}
        className="fixed inset-x-0 bottom-0 z-20 grid auto-cols-fr grid-flow-col border-t border-ink bg-sheet pb-[env(safe-area-inset-bottom)] lg:hidden print:hidden"
      >
        {entries.map((entry) => (
          <Link
            key={entry.href}
            href={entry.href}
            aria-current={isOpen(entry.href) ? 'page' : undefined}
            className={cx(
              'relative grid h-15 place-content-center justify-items-center gap-1 text-label',
              isOpen(entry.href)
                ? 'font-semibold text-carbon shadow-[inset_0_3px_var(--carbon)]'
                : 'text-ink2',
            )}
          >
            <Icon name={entry.icon} />
            {entry.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}

const ICONS = {
  shelf: 'M4 4h12v3H4zM4 9.5h12v3H4zM4 15h12v1.5H4z',
  orders: 'M5 2.5h10v15l-2.5-1.7L10 17.5l-2.5-1.7L5 17.5zM7.5 7h5M7.5 10.5h5',
  account: 'M3 5h14v11H3zM3 8.5h14M12.5 12.5h2',
  settings: 'M3 6h7M14 6h3M3 14h3M10 14h7M10 4v4h4V4zM6 12v4h4v-4z',
};
const Icon = ({ name }: { name: keyof typeof ICONS }) => (
  <svg
    viewBox="0 0 20 20"
    className="size-5"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    aria-hidden
  >
    <path d={ICONS[name]} />
  </svg>
);
