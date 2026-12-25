import { algiersDate, formatDate, formatInstant } from '@zaki/i18n';
import { Notice } from '@zaki/ui';
import { useEffect } from 'react';
import { call, session } from '../api.js';
import { useCopyDate, useReachable } from '../connection.js';
import { useT } from '../messages.js';
import { useSession } from '../session.js';

const RETRY_MS = 5000;

/** What changes how the whole screen behaves, said above it, the most limiting first. */
export function Banners() {
  const t = useT();
  const reachable = useReachable();
  const copyDate = useCopyDate();
  const { me, access } = useSession();
  const { lifecycle, license } = access.snapshot;

  useEffect(() => {
    if (reachable) return;
    // Any answer, even a refusal, ends the banner: see connection.ts.
    const timer = setInterval(() => {
      call(session.entitlements, {}).catch(() => undefined);
    }, RETRY_MS);
    return () => {
      clearInterval(timer);
    };
  }, [reachable]);

  const licence =
    license?.state === 'MISSING'
      ? t('banner.licenceMissing')
      : license?.state === 'LAPSED'
        ? t('banner.licenceLapsed')
        : license?.state === 'GRACE' && license.graceEndsAt
          ? t('banner.licenceGrace', { date: formatDate(algiersDate(license.graceEndsAt)) })
          : null;
  const readOnly =
    lifecycle === 'ARCHIVED'
      ? t('banner.archived')
      : lifecycle === 'READ_ONLY'
        ? t('banner.readOnly')
        : null;

  return (
    <>
      {!reachable && (
        <Notice tone="offline" className="px-4" title={t('banner.offline')}>
          {copyDate
            ? t('banner.offlineCopy', { time: formatInstant(copyDate.toISOString()) })
            : t('banner.offlineHint')}
        </Notice>
      )}
      {me.impersonation && (
        <Notice
          tone="info"
          className="px-4"
          title={t('banner.support', { agent: me.impersonation.agent })}
        >
          {t('banner.supportHint', {
            reason: me.impersonation.reason,
            time: formatInstant(me.impersonation.expiresAt),
          })}
        </Notice>
      )}
      {license?.clockBehind && (
        <Notice tone="bad" className="px-4">
          {t('banner.clock')}
        </Notice>
      )}
      {licence ? (
        <Notice tone={license?.state === 'GRACE' ? 'warn' : 'bad'} className="px-4">
          {licence}
        </Notice>
      ) : (
        readOnly && (
          <Notice tone="warn" className="px-4">
            {readOnly}
          </Notice>
        )
      )}
    </>
  );
}
