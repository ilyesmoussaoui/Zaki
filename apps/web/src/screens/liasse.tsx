import { useLocale } from '@zaki/ui';
import type { ReactNode } from 'react';
import { LanguageSwitch } from '../language.js';

// Back to front, in the order the copies of a real form are bound.
const COPIES = ['bg-avoir', 'bg-bl', 'bg-bc', 'bg-devis'] as const;

/** The product's own mark: a white sheet over its coloured copies, as in a carbon form. */
export function Liasse({ children }: { children: ReactNode }) {
  const { locale } = useLocale();
  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr] bg-desk">
      <header className="flex items-center justify-between px-5 py-3">
        <p className="flex items-baseline gap-2 text-[24px] font-semibold" lang="fr">
          Zaki
          <span lang="ar" className="font-sans">
            زكي
          </span>
        </p>
        <LanguageSwitch key={locale} tone="light" save={false} />
      </header>
      <main className="grid place-items-center px-5 pt-2 pb-24">
        <div className="relative w-full max-w-[430px]">
          {COPIES.map((colour, index) => {
            const offset = `${(COPIES.length - index) * 9}px`;
            return (
              <div
                key={colour}
                aria-hidden
                className={`absolute inset-0 border border-ink/25 ${colour}`}
                style={{
                  insetBlockStart: offset,
                  insetBlockEnd: `-${offset}`,
                  insetInlineStart: offset,
                  insetInlineEnd: `-${offset}`,
                }}
              />
            );
          })}
          <div className="relative border border-ink bg-sheet px-8 pt-7 pb-8">{children}</div>
        </div>
      </main>
    </div>
  );
}
