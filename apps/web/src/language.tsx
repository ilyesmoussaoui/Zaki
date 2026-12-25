import { isLocale, type Locale } from '@zaki/i18n';
import { Segmented, useLocale } from '@zaki/ui';
import { useQueryClient } from '@tanstack/react-query';
import { call, session } from './api.js';
import { useT } from './messages.js';
import { ME_KEY } from './session.js';

const KEY = 'zaki.locale';
/** The language this computer used last, for the login screen. */
export const storedLocale = (): Locale => {
  const stored = localStorage.getItem(KEY);
  return isLocale(stored) ? stored : 'fr';
};
export const storeLocale = (locale: Locale) => {
  localStorage.setItem(KEY, locale);
};

/** Switches at once. Signed in, the choice also follows the person to other computers. */
export function LanguageSwitch({ tone, save }: { tone: 'light' | 'dark'; save: boolean }) {
  const t = useT();
  const client = useQueryClient();
  const { locale, setLocale } = useLocale();
  return (
    <Segmented
      tone={tone}
      label={t('language.label')}
      value={locale === 'ar' ? 'ar' : 'fr'}
      options={[
        { value: 'fr', label: 'FR', lang: 'fr' },
        { value: 'ar', label: 'عربي', lang: 'ar' },
      ]}
      onChange={(next) => {
        setLocale(next);
        if (!save) return;
        // The screen has already changed. A lost save only means this computer remembers it alone.
        call(session.updatePreferences, { body: { locale: next } }).then(
          (me) => client.setQueryData(ME_KEY, me),
          () => undefined,
        );
      }}
    />
  );
}
