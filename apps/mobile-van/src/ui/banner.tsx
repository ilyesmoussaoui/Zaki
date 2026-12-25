import { cx } from '@zaki/ui';
import type { ReactNode } from 'react';
import { useLink, useVan } from '../day.js';
import { useT } from '../messages.js';

/** Yellow when the phone works alone, red when the office must act, nothing when all is well. */
export function LinkBanner({ end }: { end?: ReactNode }) {
  const { van } = useVan();
  const link = useLink(van);
  const t = useT();
  const { sync } = link;
  if (sync.phase === 'BLOCKED') {
    return (
      <p role="alert" className="bg-stamp-wash px-4 py-2.5 text-body font-medium text-stamp">
        {t(`link.${sync.reason}`)}
      </p>
    );
  }
  const waiting = sync.pending > 0 ? t('link.pending', { count: sync.pending }) : null;
  if (link.online && (!waiting || sync.phase === 'SENDING') && !end) return null;
  if (link.online && sync.phase !== 'WAITING' && !end) return null;
  return (
    <div
      role="status"
      className={cx(
        'flex flex-wrap justify-between gap-x-4 px-4 py-2.5 text-body font-medium',
        link.online ? 'bg-carbon-wash text-carbon-deep' : 'bg-bl',
      )}
    >
      <span>{link.online ? (waiting ?? end) : t('link.offline')}</span>
      {(!link.online || waiting) && <span>{link.online ? end : (end ?? waiting)}</span>}
    </div>
  );
}
