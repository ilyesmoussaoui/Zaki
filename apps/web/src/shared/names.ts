import { useLocale } from '@zaki/ui';

/** Picks the Arabic name when the person reads Arabic and there is one. */
export function useNames() {
  const { locale } = useLocale();
  return (fr: string, ar: string | null | undefined): string => (locale === 'ar' && ar) || fr;
}
