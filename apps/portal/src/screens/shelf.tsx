import { Button, cx, EmptyState, LoadingLine, SearchField } from '@zaki/ui';
import { useDeferredValue, useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { catalog, useApi, useApiPages, type Product } from '../api.js';
import { useCart, useQuote } from '../cart.js';
import { useNamed } from '../language.js';
import { useT } from '../messages.js';
import { PAGES } from '../place.js';
import { Refusal, Sheet, Waiting } from '../ui/kit.js';
import { ProductRow } from '../ui/product-row.js';
import { SlipAside } from '../ui/slip.js';
import { owed, Pending } from '../ui/totals.js';

interface Family {
  id: string;
  parentId: string | null;
  name: string;
  nameAr: string | null;
}

/** The price list, read as an order form: a figure in front of each article. */
export function ShelfScreen() {
  const t = useT();
  const named = useNamed();
  const [typed, setTyped] = useState('');
  const [familyId, setFamilyId] = useState<string | null>(null);
  const q = useDeferredValue(typed.trim());
  const families = useApi(catalog.families, {}, { keepPrevious: true }).data?.items ?? [];
  const usual = useApi(catalog.usual, {}).data?.items ?? [];
  const list = useApiPages(catalog.products, {
    query: { ...(q ? { q } : {}), ...(familyId ? { familyId } : {}) },
  });
  const isFront = q === '' && familyId === null;
  const family = families.find(({ id }) => id === familyId);
  return (
    <div className="grid gap-4 lg:grid-cols-[208px_minmax(0,1fr)] xl:grid-cols-[208px_minmax(0,1fr)_340px]">
      <Families items={families} chosen={familyId} onChoose={setFamilyId} />
      <div className="min-w-0">
        <Sheet className="sticky top-0 z-10 flex border-b border-rule p-3 lg:static lg:border-0 lg:px-4 lg:py-4">
          <SearchField quiet label={t('shelf.search')} value={typed} onChange={setTyped} />
        </Sheet>
        <PhoneFamilies items={families} chosen={familyId} onChoose={setFamilyId} />
        <LoadingLine active={list.isFetching} />
        {isFront && usual.length > 0 && (
          <ProductTable title={t('shelf.usual')} hint={t('shelf.usualHint')} items={usual} />
        )}
        {list.error ? (
          <Refusal error={list.error} onRetry={() => void list.refetch()} />
        ) : !list.items ? (
          <Sheet>
            <Waiting />
          </Sheet>
        ) : list.items.length === 0 ? (
          <Sheet className="p-4">
            {isFront ? (
              <EmptyState title={t('shelf.empty')} />
            ) : (
              <EmptyState title={t('shelf.none')}>{t('shelf.noneHint')}</EmptyState>
            )}
          </Sheet>
        ) : (
          <ProductTable
            title={family ? named(family.name, family.nameAr) : t('shelf.all')}
            items={list.items}
          />
        )}
        {list.hasNextPage && (
          <Sheet className="grid place-items-center p-5">
            <Button busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
              {t('action.loadMore')}
            </Button>
          </Sheet>
        )}
      </div>
      <SlipAside />
      <SlipBar />
    </div>
  );
}

function ProductTable({
  title,
  hint,
  items,
}: {
  title: string;
  hint?: string;
  items: readonly Product[];
}) {
  const t = useT();
  return (
    <section className="mb-4 bg-sheet pt-4 last:mb-0">
      <div className="px-4 pb-3">
        <h2 className="text-name">{title}</h2>
        {hint && <p className="text-label text-ink2">{hint}</p>}
      </div>
      <div
        aria-hidden
        className="hidden grid-cols-[minmax(0,1fr)_170px_142px] gap-6 border-y border-ink px-4 py-1.5 text-label text-ink2 md:grid"
      >
        <span>{t('shelf.goods')}</span>
        <span className="figure-cell">{t('shelf.price')}</span>
        <span className="text-center">{t('shelf.quantity')}</span>
      </div>
      <ul className="border-t border-ink md:border-0">
        {items.map((product) => (
          <ProductRow key={product.id} product={product} />
        ))}
      </ul>
    </section>
  );
}

const roots = (items: readonly Family[]) =>
  items.filter(({ parentId }) => !items.some(({ id }) => id === parentId));

interface FamilyChoice {
  items: readonly Family[];
  chosen: string | null;
  onChoose: (id: string | null) => void;
}

/** The chosen family and those above it, whose children are shown. */
function openPath(items: readonly Family[], chosen: string | null): string[] {
  const path: string[] = [];
  let at = items.find(({ id }) => id === chosen);
  while (at && !path.includes(at.id)) {
    path.unshift(at.id);
    const { parentId } = at;
    at = items.find(({ id }) => id === parentId);
  }
  return path;
}

function Families({ items, chosen, onChoose }: FamilyChoice) {
  const t = useT();
  const named = useNamed();
  const open = openPath(items, chosen);
  const entry = (id: string | null, label: string, depth: number) => (
    <button
      key={id ?? 'all'}
      type="button"
      aria-pressed={chosen === id}
      style={{ paddingInlineStart: `${16 + depth * 14}px` }}
      className={cx(
        'block w-full border-b border-rule2 py-2.5 pe-3 text-start',
        chosen === id
          ? 'bg-carbon-wash font-semibold text-carbon-deep shadow-[inset_3px_0_var(--carbon)] rtl:shadow-[inset_-3px_0_var(--carbon)]'
          : 'hover:bg-well',
      )}
      onClick={() => {
        onChoose(id);
      }}
    >
      <bdi>{label}</bdi>
    </button>
  );
  const branch = (list: readonly Family[], depth: number): ReactNode[] =>
    list.flatMap((family) => [
      entry(family.id, named(family.name, family.nameAr), depth),
      ...(open.includes(family.id)
        ? branch(
            items.filter(({ parentId }) => parentId === family.id),
            depth + 1,
          )
        : []),
    ]);
  return (
    <nav
      aria-label={t('shelf.families')}
      className="sticky top-4 hidden max-h-[calc(100dvh-2rem)] self-start overflow-y-auto bg-sheet lg:block"
    >
      {entry(null, t('shelf.all'), 0)}
      {branch(roots(items), 0)}
    </nav>
  );
}

function PhoneFamilies({ items, chosen, onChoose }: FamilyChoice) {
  const t = useT();
  const named = useNamed();
  const open = openPath(items, chosen);
  const rows = [
    roots(items),
    ...open.map((parent) => items.filter(({ parentId }) => parentId === parent)),
  ].filter((row) => row.length > 0);
  if (rows.length === 0) return null;
  return (
    <nav aria-label={t('shelf.families')} className="grid gap-2 bg-sheet pb-3 lg:hidden">
      {rows.map((row, depth) => (
        <div key={depth} className="quiet-scroll flex gap-2 px-3 first:pt-3">
          {row.map((family) => {
            const isOpen = open.includes(family.id);
            return (
              <button
                key={family.id}
                type="button"
                aria-pressed={isOpen}
                className={cx(
                  'h-9 shrink-0 rounded-paper border px-3 whitespace-nowrap',
                  isOpen ? 'border-ink bg-ink font-semibold text-sheet' : 'border-rule',
                )}
                onClick={() => {
                  onChoose(isOpen ? family.parentId : family.id);
                }}
              >
                <bdi>{named(family.name, family.nameAr)}</bdi>
              </button>
            );
          })}
        </div>
      ))}
    </nav>
  );
}

/** Where there is no room for the slip: what it holds, and the way to it. */
function SlipBar() {
  const t = useT();
  const { lines } = useCart();
  const { quote, isCurrent } = useQuote();
  if (lines.length === 0) return null;
  return (
    <Link
      href={PAGES.cart}
      className="fixed inset-x-0 bottom-[calc(3.75rem+env(safe-area-inset-bottom))] z-20 flex h-15 items-center justify-between gap-4 bg-carbon px-4 text-sheet hover:bg-carbon-deep lg:bottom-0 xl:hidden"
    >
      <span>
        <span className="block text-label text-carbon-wash">
          {t('cart.lines', { count: lines.length })}
        </span>
        <span className="text-portal-lg font-semibold">{t('cart.see')}</span>
      </span>
      <Pending
        value={quote && owed(quote.totals)}
        isCurrent={isCurrent}
        className="text-portal-price font-semibold"
      />
    </Link>
  );
}
