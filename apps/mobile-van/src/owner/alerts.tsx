import { api } from '@zaki/contracts';
import { formatInstant } from '@zaki/i18n';
import { Button, ErrorNotice, LoadingLine } from '@zaki/ui';
import { AlertItem } from '@zaki/ui/owner';
import { Screen } from '../ui/kit.js';
import { useApiPages } from './api.js';
import { useT } from './messages.js';
import { OWNER_PATH } from './place.js';

/** `25/12 21:05`: the year is on the documents. */
const shortInstant = (at: string): string => formatInstant(at).replace(/\/\d{4}/, '');

export function AlertsScreen() {
  const t = useT();
  const pages = useApiPages(api.ownerAlerts.list, { query: {} });
  return (
    <Screen title={t('alerts.title')} back={OWNER_PATH}>
      <LoadingLine active={pages.isFetching} />
      {pages.error && <ErrorNotice error={pages.error} onRetry={() => void pages.refetch()} />}
      {pages.items?.length === 0 && <p className="p-4 text-ink2">{t('alerts.none')}</p>}
      <ul className="px-4">
        {pages.items?.map((alert) => (
          <AlertItem
            key={alert.id}
            alert={alert}
            time={<span className="figure">{shortInstant(alert.at)}</span>}
          />
        ))}
      </ul>
      {pages.hasNextPage && (
        <Button
          className="m-4"
          busy={pages.isFetchingNextPage}
          onClick={() => void pages.fetchNextPage()}
        >
          {t('action.loadMore')}
        </Button>
      )}
    </Screen>
  );
}
