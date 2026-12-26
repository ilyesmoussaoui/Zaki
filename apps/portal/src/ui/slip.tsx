import { Amount, ErrorNotice } from '@zaki/ui';
import type { ReactNode } from 'react';
import { useCart, useQuote } from '../cart.js';
import { useNamed } from '../language.js';
import { useT } from '../messages.js';
import { PAGES } from '../place.js';
import { ButtonLink, Packed } from './kit.js';
import { MinimumNote } from './notes.js';
import { TotalBlock } from './totals.js';

/** The heading of an order, on the blue paper of a BC. */
export const SlipHead = ({ title, below }: { title: ReactNode; below?: ReactNode }) => (
  <div className="bg-bc px-4 pt-3 pb-3.5">
    <h2 className="text-name">{title}</h2>
    {below && <p className="mt-0.5 text-label">{below}</p>}
  </div>
);

/** The slip beside the price list, on a screen wide enough for both. */
export function SlipAside() {
  const t = useT();
  const named = useNamed();
  const { lines } = useCart();
  const { quote, error, refetch, isCurrent } = useQuote();
  return (
    <aside
      aria-label={t('cart.title')}
      className="sticky top-4 hidden max-h-[calc(100dvh-2rem)] flex-col self-start xl:flex"
    >
      <SlipHead
        title={t('cart.title')}
        below={lines.length > 0 ? t('cart.lines', { count: lines.length }) : t('cart.draft')}
      />
      {lines.length === 0 ? (
        <div className="bg-sheet px-4 py-6">
          <p className="font-semibold">{t('cart.empty')}</p>
          <p className="mt-0.5 text-ink2">{t('cart.emptyHint')}</p>
          <MinimumNote />
        </div>
      ) : (
        <>
          <ul className="min-h-0 flex-1 overflow-y-auto bg-sheet px-4">
            {quote?.lines.map((line) => (
              <li
                key={`${line.productId}/${line.packagingId}`}
                className="border-b border-rule2 py-2.5"
              >
                <div className="flex items-baseline justify-between gap-3">
                  <bdi className="min-w-0 leading-snug font-medium">
                    {named(line.name, line.nameAr)}
                  </bdi>
                  {line.lineHt !== null && <Amount value={line.lineHt} />}
                </div>
                <Packed
                  className="text-label text-ink2"
                  quantity={line.quantity}
                  label={named(line.packaging, line.packagingAr)}
                />
                {line.problem && (
                  <p className="text-label font-medium text-stamp">
                    {t(`problem.${line.problem}`)}
                  </p>
                )}
                {line.free.map((free) => (
                  <p key={free.packagingId} className="text-label font-medium text-ok">
                    {t('cart.free')} :{' '}
                    <Packed
                      quantity={free.quantity}
                      label={named(free.packaging, free.packagingAr)}
                    />{' '}
                    {free.productId !== line.productId && (
                      <bdi>{named(free.name, free.nameAr)}</bdi>
                    )}
                  </p>
                ))}
              </li>
            ))}
          </ul>
          {error && <ErrorNotice error={error} onRetry={() => void refetch()} />}
          <TotalBlock totals={quote?.totals} isCurrent={isCurrent} />
          <div className="bg-sheet p-4">
            {quote?.missingHt && <MinimumNote missing={quote.missingHt} />}
            <ButtonLink href={PAGES.cart} variant="primary" className="w-full">
              {t('cart.check')}
            </ButtonLink>
          </div>
        </>
      )}
      <div className="slip-edge" aria-hidden />
    </aside>
  );
}
