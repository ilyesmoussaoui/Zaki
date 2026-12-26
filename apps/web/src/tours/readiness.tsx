import { GoLink, Notice } from '@zaki/ui';
import { api, type VanReadiness } from '@zaki/contracts';
import { useLocation } from 'wouter';
import { useApi } from '../api.js';
import { useSession } from '../session.js';
import { useNames } from '../shared/names.js';
import { useT } from './messages.js';

export function useReadiness(routeId: string | undefined) {
  const { can } = useSession();
  return useApi(
    api.vanTours.readiness,
    { query: routeId ? { routeId } : {} },
    { enabled: can(api.vanTours.readiness) },
  ).data;
}

const SHOWN = 5;

/** What the phone would refuse at the shop, said while the van is still at the depot. */
export function ReadinessNotice({
  readiness,
  className = '',
}: {
  readiness: VanReadiness | undefined;
  className?: string;
}) {
  const t = useT();
  const name = useNames();
  const { can } = useSession();
  const [location] = useLocation();
  if (!readiness) return null;
  if (readiness.document === null) {
    return (
      <Notice
        tone="bad"
        className={className}
        title={t('ready.nothing')}
        action={
          can(api.company.update) && (
            <GoLink href="/settings/company">{t('ready.openCompany')}</GoLink>
          )
        }
      >
        {t(can(api.company.update) ? 'ready.nothingHint' : 'ready.nothingAsk')}
      </Notice>
    );
  }
  const { refused } = readiness;
  if (refused.length === 0) return null;
  return (
    <Notice tone="warn" className={className} title={t('ready.refused', { count: refused.length })}>
      <ul className="mt-1 grid gap-0.5 font-normal">
        {refused.slice(0, SHOWN).map((client) => {
          const label = <bdi>{name(client.name, client.nameAr)}</bdi>;
          return (
            <li key={client.clientId}>
              {can(api.clients.get) ? (
                <GoLink
                  href={`/clients/directory/${client.clientId}?back=${encodeURIComponent(location)}`}
                >
                  {label}
                </GoLink>
              ) : (
                label
              )}
              <span className="block text-label text-ink2">{t(`ready.${client.reason}`)}</span>
            </li>
          );
        })}
      </ul>
      {refused.length > SHOWN && (
        <p className="mt-1 font-normal">{t('ready.more', { count: refused.length - SHOWN })}</p>
      )}
    </Notice>
  );
}
