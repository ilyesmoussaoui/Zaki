import type { Locale } from '@zaki/i18n';
import { Segmented } from '@zaki/ui';
import { useT } from './messages.js';

export function LanguageSwitch({
  locale,
  onChange,
}: {
  locale: Locale;
  onChange: (locale: Locale) => void;
}) {
  const t = useT();
  return (
    <Segmented
      tone="dark"
      label={t('language.label')}
      value={locale === 'ar' ? 'ar' : 'fr'}
      options={[
        { value: 'fr', label: 'FR', lang: 'fr' },
        { value: 'ar', label: 'عربي', lang: 'ar' },
      ]}
      onChange={onChange}
    />
  );
}
