import type { ReactNode } from 'react';
import type { Front } from '../api.js';
import { LanguageChoice, usePortalLocale } from '../language.js';
import type { Place } from '../place.js';
import { CallSupplier, Logo, Name } from './kit.js';

const COPIES = ['bg-devis', 'bg-bc', 'bg-bl', 'bg-avoir'];

/**
 * The page before the portal: the wholesaler's name on one side, the form on the other. The edges
 * are the coloured copies of the forms their clients already know.
 */
export function Door({
  front,
  place,
  children,
}: {
  front?: Front | undefined;
  place?: Place | undefined;
  children: ReactNode;
}) {
  const locale = usePortalLocale();
  const welcome = front && (front.welcome[locale] ?? front.welcome.fr);
  return (
    <div className="grid min-h-dvh grid-rows-[auto_1fr] bg-sheet lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:grid-rows-1">
      <header className="on-dark relative flex flex-col justify-between gap-8 bg-carbon-deep px-6 pt-5 pb-9 text-sheet lg:p-14">
        <div className="flex justify-end lg:justify-start">
          <LanguageChoice tone="dark" save={false} />
        </div>
        <div className="grid gap-4">
          {front && place && <Logo front={front} place={place} size="door" />}
          {front ? (
            <>
              <h1 className="text-title text-balance lg:text-[54px]">
                <Name of={front} />
              </h1>
              {welcome && (
                <p dir="auto" className="max-w-[46ch] text-portal-lg whitespace-pre-line">
                  {welcome}
                </p>
              )}
              <p>
                <CallSupplier phone={front.phone} />
              </p>
            </>
          ) : (
            <h1 className="text-title lg:text-[54px]">
              Zaki <span lang="ar">زكي</span>
            </h1>
          )}
        </div>
        <p className="hidden text-label text-carbon-soft lg:block">
          {front && (
            <>
              Zaki <span lang="ar">زكي</span>
            </>
          )}
        </p>
        <div
          aria-hidden
          className="absolute inset-x-0 bottom-0 grid h-2 grid-cols-4 lg:inset-y-0 lg:start-auto lg:end-0 lg:h-auto lg:w-3 lg:grid-cols-1"
        >
          {COPIES.map((color) => (
            <span key={color} className={color} />
          ))}
        </div>
      </header>
      <main className="flex justify-center px-6 py-8 lg:items-center">
        <div className="w-full max-w-[400px]">{children}</div>
      </main>
    </div>
  );
}
