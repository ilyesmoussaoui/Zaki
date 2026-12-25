import { Liasse as Paper, useLocale } from '@zaki/ui';
import type { ReactNode } from 'react';
import { LanguageSwitch } from '../language.js';

/** The sheet of every screen before the sign-in, with the choice of language. */
export function Liasse({ wide = false, children }: { wide?: boolean; children: ReactNode }) {
  const { locale } = useLocale();
  return (
    <Paper wide={wide} corner={<LanguageSwitch key={locale} tone="light" save={false} />}>
      {children}
    </Paper>
  );
}
