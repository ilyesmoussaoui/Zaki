import { isLocale, type Locale } from '@zaki/i18n';
import { Segmented, useLocale } from '@zaki/ui';
import { useT } from './messages.js';

const KEY = 'zaki.locale';
export const storedLocale = (): Locale => {
  const stored = localStorage.getItem(KEY);
  return isLocale(stored) ? stored : 'fr';
};
export const storeLocale = (locale: Locale): void => {
  localStorage.setItem(KEY, locale);
};

export function LanguageChoice({ tone = 'dark' }: { tone?: 'light' | 'dark' }) {
  const t = useT();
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
      onChange={setLocale}
    />
  );
}
