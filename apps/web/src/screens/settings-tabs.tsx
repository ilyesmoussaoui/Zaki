import { allows, LinkTabs, SETTINGS_SECTION } from '@zaki/ui';
import type { ReactNode } from 'react';
import { useLocation } from 'wouter';
import { useT } from '../messages.js';
import { useSession } from '../session.js';

/** The settings pages share one sheet and move between each other by tabs. */
export function SettingsSheet({ children }: { children: ReactNode }) {
  const t = useT();
  const { access } = useSession();
  const [location] = useLocation();
  return (
    <div className="flex flex-1 flex-col bg-sheet">
      <div className="border-b border-ink px-6 pt-5">
        <h1 className="text-title">{t('nav.settings')}</h1>
        <div className="mt-2">
          <LinkTabs
            label={t('nav.settings')}
            current={location}
            items={SETTINGS_SECTION.pages
              .filter((page) => allows(page, access))
              .map((page) => ({ href: page.path, label: t(page.label) }))}
          />
        </div>
      </div>
      <div className="px-6 pt-6 pb-8">{children}</div>
    </div>
  );
}
