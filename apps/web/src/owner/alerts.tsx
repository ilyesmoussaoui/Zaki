import { ALERT_CODES, api, type AlertCode } from '@zaki/contracts';
import { algiersDate, formatInstant, formatLongDate } from '@zaki/i18n';
import {
  Button,
  EmptyState,
  ErrorNotice,
  GoLink,
  LinkTabs,
  LoadingLine,
  useLocale,
} from '@zaki/ui';
import { AlertItem } from '@zaki/ui/owner';
import { useState } from 'react';
import { Redirect, Route, Switch } from 'wouter';
import { useApiPages } from '../api.js';
import { useSession } from '../session.js';
import { FilterSelect } from '../shared/ledger.js';
import { AlertSettings } from './alert-settings.js';
import { alertHref } from './links.js';
import { useT } from './messages.js';

const HISTORY = '/owner/alerts';
const SETTINGS = '/owner/alerts/settings';

/** What happened, and for those who decide it, what should be told and to whom. */
export function Alerts() {
  const { can } = useSession();
  const canRead = can(api.ownerAlerts.list);
  const canSet = can(api.alertRules.list);
  return (
    <Switch>
      {canSet && (
        <Route path={SETTINGS}>
          <Page current={SETTINGS} tabs={canRead}>
            <AlertSettings />
          </Page>
        </Route>
      )}
      {canRead && (
        <Route path={HISTORY}>
          <Page current={HISTORY} tabs={canSet}>
            <History />
          </Page>
        </Route>
      )}
      <Redirect to={canRead ? HISTORY : SETTINGS} replace />
    </Switch>
  );
}

function Page({
  current,
  tabs,
  children,
}: {
  current: string;
  /** Whether this person has both pages to move between. */
  tabs: boolean;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <div className="flex flex-1 flex-col bg-sheet">
      <div className="border-b border-ink px-7 pt-5">
        <h1 className="text-title">{t('alerts.title')}</h1>
        <div className="mt-2 min-h-3">
          {tabs && (
            <LinkTabs
              label={t('alerts.title')}
              current={current}
              items={[
                { href: HISTORY, label: t('alerts.history') },
                { href: SETTINGS, label: t('alerts.settings') },
              ]}
            />
          )}
        </div>
      </div>
      {children}
    </div>
  );
}

type Code = AlertCode | 'ALL';

function History() {
  const t = useT();
  const { locale } = useLocale();
  const { can } = useSession();
  const [code, setCode] = useState<Code>('ALL');
  const pages = useApiPages(api.ownerAlerts.list, {
    query: { ...(code === 'ALL' ? {} : { code }) },
  });
  const today = algiersDate(new Date());
  const yesterday = algiersDate(new Date(Date.now() - 86_400_000));
  const nameOf = (date: string) =>
    date === today
      ? t('alerts.today')
      : date === yesterday
        ? t('alerts.yesterday')
        : formatLongDate(date, locale);
  const days = new Map<string, api.OwnerAlert[]>();
  for (const alert of pages.items ?? []) {
    const date = algiersDate(alert.at);
    days.set(date, [...(days.get(date) ?? []), alert]);
  }
  return (
    <div className="px-7 pt-5 pb-10">
      <FilterSelect<Code>
        label={t('alerts.kind')}
        value={code}
        options={[
          { value: 'ALL', label: t('alerts.every') },
          ...ALERT_CODES.map((value) => ({ value, label: t(`rule.${value}`) })),
        ]}
        onChange={setCode}
      />
      <div className="mt-3">
        <LoadingLine active={pages.isFetching} />
      </div>
      {pages.error && <ErrorNotice error={pages.error} onRetry={() => void pages.refetch()} />}
      {pages.items?.length === 0 && (
        <EmptyState title={t('alerts.none')}>{t('alerts.noneHint')}</EmptyState>
      )}
      {[...days].map(([date, alerts]) => (
        <section
          key={date}
          className="grid gap-x-10 border-t border-ink pt-1 pb-5 min-[900px]:grid-cols-[210px_minmax(0,760px)]"
        >
          <h2 className="pt-3 text-[15px] first-letter:uppercase">{nameOf(date)}</h2>
          <ul>
            {alerts.map((alert) => {
              const href = alertHref(alert, can);
              return (
                <AlertItem
                  key={alert.id}
                  alert={alert}
                  time={<span className="figure">{formatInstant(alert.at).slice(-5)}</span>}
                  action={href && <GoLink href={href}>{t('alert.open')}</GoLink>}
                />
              );
            })}
          </ul>
        </section>
      ))}
      {pages.hasNextPage && (
        <Button busy={pages.isFetchingNextPage} onClick={() => void pages.fetchNextPage()}>
          {t('action.loadMore')}
        </Button>
      )}
    </div>
  );
}
