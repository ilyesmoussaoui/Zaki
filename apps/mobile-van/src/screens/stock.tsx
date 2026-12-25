import { D, sum } from '@zaki/fiscal-engine';
import { formatQuantity } from '@zaki/i18n';
import { Figure } from '@zaki/ui';
import { useState } from 'react';
import { useVan } from '../day.js';
import { useT } from '../messages.js';
import { inPackages, matches, useName } from '../ui/helpers.js';
import { Screen } from '../ui/kit.js';
import { SearchBox } from './route.js';

export function StockScreen() {
  const { day } = useVan();
  const t = useT();
  const name = useName();
  const [query, setQuery] = useState('');
  const rows = [...new Set(day.stock.map((s) => s.productId))].flatMap((productId) => {
    const product = day.products.get(productId);
    if (!product || !matches(query, product.nameFr, product.nameAr, product.sku)) return [];
    const own = day.stock.filter((s) => s.productId === productId);
    const total = (key: 'loaded' | 'sold' | 'free' | 'returned' | 'damaged' | 'onHand') =>
      sum(own.map((s) => D(s[key])));
    return [{ product, total }];
  });
  return (
    <Screen
      title={t('stock.title')}
      below={<bdi dir="ltr">{day.sections.tour?.vehicle.plate}</bdi>}
      back="/"
    >
      <SearchBox label={t('sale.search')} value={query} onChange={setQuery} />
      {rows.map(({ product, total }) => {
        const loaded = total('loaded');
        const left = total('onHand');
        const share = loaded.isZero() ? '0' : left.div(loaded).times(100).toFixed(1);
        return (
          <div key={product.id} className="grid gap-1.5 border-b border-rule2 px-4 py-3">
            <div className="flex items-baseline justify-between gap-3">
              <b className="font-semibold">{name(product.nameFr, product.nameAr)}</b>
              <span className="text-end font-semibold">{inPackages(product, left, name)}</span>
            </div>
            <div className="h-1.5 bg-rule2" aria-hidden>
              <div className="h-full bg-carbon" style={{ inlineSize: `${share}%` }} />
            </div>
            <p className="text-[13px] text-ink2">
              {t('stock.loaded')} <Figure>{formatQuantity(loaded.toFixed(4))}</Figure> ·{' '}
              {t('stock.sold')}{' '}
              <Figure>{formatQuantity(total('sold').plus(total('free')).toFixed(4))}</Figure>
              {total('returned').gt(0) && (
                <>
                  {' '}
                  · {t('stock.back')}{' '}
                  <Figure>{formatQuantity(total('returned').toFixed(4))}</Figure>
                </>
              )}
            </p>
            {total('damaged').gt(0) && (
              <p className="text-[13px] font-medium text-warn">
                {t('stock.damaged', { quantity: inPackages(product, total('damaged'), name) })}
              </p>
            )}
          </div>
        );
      })}
    </Screen>
  );
}
