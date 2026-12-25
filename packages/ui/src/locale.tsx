import {
  commonMessages,
  createTranslator,
  directionOf,
  type Catalog,
  type Catalogs,
  type Locale,
  type Translator,
} from '@zaki/i18n';
import { createContext, use, useLayoutEffect, useMemo, type ReactNode } from 'react';

interface LocaleContextValue {
  readonly locale: Locale;
  readonly setLocale: (locale: Locale) => void;
}

const LocaleContext = createContext<LocaleContextValue | null>(null);

/** Holds the language and mirrors the whole page through `<html lang dir>`. */
export function LocaleProvider({
  locale,
  onChange,
  children,
}: {
  locale: Locale;
  onChange: (locale: Locale) => void;
  children: ReactNode;
}) {
  // Before paint, so a switch never shows one frame of Arabic laid out left-to-right.
  useLayoutEffect(() => {
    document.documentElement.lang = locale;
    document.documentElement.dir = directionOf(locale);
  }, [locale]);
  const value = useMemo(() => ({ locale, setLocale: onChange }), [locale, onChange]);
  return <LocaleContext value={value}>{children}</LocaleContext>;
}

export function useLocale(): LocaleContextValue {
  const value = use(LocaleContext);
  if (!value) throw new Error('useLocale needs a LocaleProvider');
  return value;
}

/** Builds the `useT` hook of an application from its own catalog. */
export function createUseT<const Source extends Catalog>(catalogs: Catalogs<Source>) {
  const translators = new Map<Locale, Translator<Source>>();
  return function useT(): Translator<Source> {
    const { locale } = useLocale();
    let translator = translators.get(locale);
    if (!translator) {
      translator = createTranslator(catalogs, locale);
      translators.set(locale, translator);
    }
    return translator;
  };
}

/** Words the components themselves need: close, show password, loading. */
export const useCommonT = createUseT(commonMessages);
