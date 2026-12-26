import { isLocale, type Locale } from '@zaki/i18n';
import { Segmented, useLocale } from '@zaki/ui';
import { call, session } from './api.js';
import { useT } from './messages.js';

const KEY = 'zaki.portal.locale';
/** The portal speaks French and Arabic. Anything else kept by the browser is ignored. */
export const storedLocale = (): Locale | null => {
  const stored = localStorage.getItem(KEY);
  return isLocale(stored) && stored !== 'en' ? stored : null;
};
export const storeLocale = (locale: Locale): void => {
  localStorage.setItem(KEY, locale);
};
/** For a first visit: the language of the phone, when it is one of the two. */
export const firstLocale = (): Locale =>
  storedLocale() ?? (navigator.language.startsWith('ar') ? 'ar' : 'fr');

export const usePortalLocale = (): 'fr' | 'ar' => (useLocale().locale === 'ar' ? 'ar' : 'fr');

/** Arabic names are optional. A missing one is read in French. */
export function useNamed() {
  const locale = usePortalLocale();
  return (french: string, arabic: string | null): string =>
    locale === 'ar' ? (arabic ?? french) : french;
}

export function LanguageChoice({ tone, save }: { tone: 'light' | 'dark'; save: boolean }) {
  const t = useT();
  const { setLocale } = useLocale();
  return (
    <Segmented
      tone={tone}
      label={t('language.label')}
      value={usePortalLocale()}
      options={[
        { value: 'fr', label: 'FR', lang: 'fr' },
        { value: 'ar', label: 'عربي', lang: 'ar' },
      ]}
      onChange={(next) => {
        setLocale(next);
        // The page has already changed. A lost save only means this device remembers it alone.
        if (save) call(session.setLocale, { body: { locale: next } }).catch(() => undefined);
      }}
    />
  );
}
