import { api } from '@zaki/contracts';
import { formatCount } from '@zaki/i18n';
import { cx, Link, useLocale, type SurfaceSection } from '@zaki/ui';
import { useLocation } from 'wouter';
import { useApi } from '../api.js';
import { LanguageSwitch } from '../language.js';
import { useT } from '../messages.js';
import { SyncSign } from '../server/sync-sign.js';
import { useSession } from '../session.js';

/** Orders that clients sent and nobody answered yet, seen from every page. */
function WaitingOrders() {
  const t = useT();
  const { can } = useSession();
  const { waiting = 0 } =
    useApi(api.receivedOrders.count, {}, { enabled: can(api.receivedOrders.count) }).data ?? {};
  if (waiting === 0) return null;
  return (
    <span className="ms-1.5 rounded-paper bg-bc px-1.5 py-px text-label font-semibold text-ink">
      <span aria-hidden className="figure">
        {formatCount(waiting)}
      </span>
      <span className="sr-only">{t('shell.waitingOrders', { count: waiting })}</span>
    </span>
  );
}

export function Header({
  sections,
  onLogout,
}: {
  sections: readonly SurfaceSection[];
  onLogout: () => void;
}) {
  const t = useT();
  const { locale } = useLocale();
  const { me, dossier, openDossier } = useSession();
  const [location] = useLocation();
  const nameOf = (item: { legalName: string; legalNameAr: string | null }) =>
    (locale === 'ar' && item.legalNameAr) || item.legalName;
  const current = (key: string) => location === `/${key}` || location.startsWith(`/${key}/`);

  /** A company with every module still gets one row of menu on a 1366 px screen. */
  const many = sections.length > 10;

  return (
    <header className="on-dark flex flex-wrap items-center gap-x-5 bg-carbon-deep px-4 text-sheet">
      <Link
        href="/"
        className="flex items-baseline gap-1.5 py-2 text-[21px] font-semibold"
        aria-label={t('shell.home')}
      >
        <span lang="fr">Zaki</span>
        <span lang="ar" className="text-bl">
          زكي
        </span>
      </Link>
      <nav
        aria-label={t('shell.menu')}
        className={cx(
          'flex min-w-0 flex-1 flex-wrap',
          // The menu takes a row of its own rather than leaving its last word alone on a second one.
          many
            ? 'max-[1439px]:order-last max-[1439px]:-mx-2.5 max-[1439px]:basis-full'
            : 'max-[1240px]:order-last max-[1240px]:-mx-2.5 max-[1240px]:basis-full',
        )}
      >
        {sections.map((section) => (
          <Link
            key={section.key}
            href={`/${section.key}`}
            aria-current={current(section.key) ? 'page' : undefined}
            className={cx(
              'py-3',
              many
                ? 'px-1 max-[800px]:text-label min-[960px]:max-[1439px]:px-2.5 min-[1600px]:px-2.5'
                : 'px-2.5',
              current(section.key)
                ? 'font-semibold shadow-[inset_0_-3px_var(--bl)]'
                : 'text-carbon-wash hover:text-sheet',
            )}
          >
            {t(section.label)}
            {section.key === 'portal' && <WaitingOrders />}
          </Link>
        ))}
      </nav>
      <div className="ms-auto flex flex-wrap items-center gap-x-4 gap-y-1 py-1.5">
        <SyncSign />
        {dossier && me.dossiers.length > 1 ? (
          <select
            aria-label={t('shell.company')}
            value={dossier.id}
            className="h-8 max-w-[230px] rounded-paper border border-carbon-wash/50 bg-carbon-deep px-1.5 font-semibold"
            onChange={(event) => {
              openDossier(event.target.value);
            }}
          >
            {me.dossiers.map((item) => (
              <option key={item.id} value={item.id}>
                {nameOf(item)}
              </option>
            ))}
          </select>
        ) : (
          <b className="font-semibold">{dossier ? nameOf(dossier) : me.tenant.displayName}</b>
        )}
        <Link
          href="/settings"
          aria-current={current('settings') ? 'page' : undefined}
          className={cx(
            'underline-offset-3 hover:underline',
            current('settings') ? 'font-semibold underline' : 'text-carbon-wash',
          )}
        >
          {(locale === 'ar' && me.user.fullNameAr) || me.user.fullName}
        </Link>
        <LanguageSwitch tone="dark" save={!me.impersonation} />
        <button
          type="button"
          className="text-carbon-wash underline underline-offset-3 hover:text-sheet"
          onClick={onLogout}
        >
          {t('action.logout')}
        </button>
      </div>
    </header>
  );
}
