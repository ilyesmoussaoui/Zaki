import { formatAmount, formatQuantity, formatRate } from '@zaki/i18n';
import { Amount, Chip, cx, type Tone } from '@zaki/ui';
import { compare, multiply, quotient, round } from '@zaki/ui/decimal';
import { memo, useState } from 'react';
import type { Offer, Packaging, Product } from '../api.js';
import { useCart } from '../cart.js';
import { useNamed } from '../language.js';
import { useMe } from '../me.js';
import { useT } from '../messages.js';
import { CallSupplier, Name, Stepper } from './kit.js';

/** The price that holds for this many: the last step reached, or the first one before that. */
export const priceFor = ({ prices }: Packaging, quantity: string | null) =>
  prices.findLast((step) => compare(step.from, quantity ?? '0') <= 0) ?? prices[0];

const STOCK: Record<NonNullable<Product['availability']>, Tone> = {
  AVAILABLE: 'ok',
  LOW: 'warn',
  OUT: 'mute',
};
export function Availability({ value }: { value: Product['availability'] }) {
  const t = useT();
  return value === null ? null : <Chip tone={STOCK[value]}>{t(`stock.${value}`)}</Chip>;
}

export const ProductRow = memo(function ProductRow({ product }: { product: Product }) {
  const t = useT();
  const named = useNamed();
  const { ordering, supplier } = useMe();
  const { quantityOf, set } = useCart();
  const { packagings } = product;
  const [chosen, setChosen] = useState<string | null>(null);
  const packaging =
    packagings.find(({ id }) => id === chosen) ??
    // Coming back to the page: the packaging that is already in the slip.
    packagings.find(({ id }) => quantityOf(product.id, id) !== null) ??
    packagings.find(({ isDefault }) => isDefault) ??
    packagings[0];
  if (!packaging) return null;
  const quantity = quantityOf(product.id, packaging.id);
  const name = named(product.name, product.nameAr);
  const isOrdered = packagings.some(({ id }) => quantityOf(product.id, id) !== null);
  return (
    <li
      className={cx(
        'grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-3 border-b border-rule2 px-4 py-3.5 md:grid-cols-[minmax(0,1fr)_170px_142px]',
        isOrdered && 'shadow-[inset_4px_0_var(--bc)] rtl:shadow-[inset_-4px_0_var(--bc)]',
      )}
    >
      <div className="col-span-2 min-w-0 md:col-span-1">
        <p className="text-portal-lg leading-snug font-semibold">
          <Name of={product} />
        </p>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-label text-ink2">
          <span className="figure">{product.sku}</span>
          <Availability value={product.availability} />
          {product.offers.map((offer, index) => (
            <OfferText key={index} offer={offer} />
          ))}
        </div>
        <Packagings
          product={product}
          chosen={packaging.id}
          onChoose={setChosen}
          quantityOf={(id) => quantityOf(product.id, id)}
        />
      </div>
      <Price packaging={packaging} quantity={quantity} />
      {packaging.prices.length > 0 ? (
        <Stepper
          name={name}
          value={quantity}
          disabled={ordering.state !== 'OPEN'}
          onChange={(next) => {
            set(product.id, packaging.id, next);
          }}
        />
      ) : (
        <CallSupplier phone={supplier.phone} className="justify-self-end text-carbon" />
      )}
    </li>
  );
});

function Packagings({
  product,
  chosen,
  onChoose,
  quantityOf,
}: {
  product: Product;
  chosen: string;
  onChoose: (id: string) => void;
  quantityOf: (id: string) => string | null;
}) {
  const t = useT();
  const named = useNamed();
  const [only, ...others] = product.packagings;
  if (only && others.length === 0) {
    return (
      <p className="mt-1.5">
        <bdi>{named(only.label, only.labelAr)}</bdi>
      </p>
    );
  }
  return (
    <div
      role="group"
      aria-label={`${t('shelf.packaging')} : ${named(product.name, product.nameAr)}`}
      className="mt-2 flex flex-wrap gap-1.5"
    >
      {product.packagings.map((packaging) => {
        const quantity = quantityOf(packaging.id);
        return (
          <button
            key={packaging.id}
            type="button"
            aria-pressed={packaging.id === chosen}
            className={cx(
              'inline-flex h-8 items-center gap-1.5 rounded-paper border px-2.5 text-[13.5px]',
              packaging.id === chosen
                ? 'border-ink font-semibold shadow-[inset_0_0_0_1px_var(--ink)]'
                : 'border-rule text-ink2 hover:border-ink3',
            )}
            onClick={() => {
              onChoose(packaging.id);
            }}
          >
            <bdi>{named(packaging.label, packaging.labelAr)}</bdi>
            {quantity !== null && (
              <span className="figure rounded-paper bg-bc px-1.5 font-semibold text-ink">
                {formatQuantity(quantity)}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

function Price({ packaging, quantity }: { packaging: Packaging; quantity: string | null }) {
  const t = useT();
  const price = priceFor(packaging, quantity);
  if (!price) return <p className="text-ink2 md:figure-cell">{t('shelf.noPrice')}</p>;
  const isPack = compare(packaging.factor, '1') > 0;
  // The first step is the price itself, unless even that one starts at some quantity.
  const steps = packaging.prices.filter(
    (step, index) => step !== price && (index > 0 || compare(step.from, '1') > 0),
  );
  return (
    <div className="md:figure-cell">
      <p>
        <Amount value={price.unitHt} className="text-portal-price font-semibold" />
        {quantity !== null && (
          <span className="ms-2 text-label text-ink2 md:hidden">
            = <Amount value={multiply(price.unitHt, quantity)} />
          </span>
        )}
      </p>
      <p className="text-label text-ink2">
        {t('shelf.ttc', { price: formatAmount(price.unitTtc) })}
      </p>
      {isPack && (
        <p className="text-label text-ink2">
          {t('shelf.each', {
            price: formatAmount(cents(quotient(price.unitHt, packaging.factor))),
          })}
        </p>
      )}
      {steps.map((step) => (
        <p key={step.from} className="text-label font-medium text-carbon">
          {t('shelf.from', {
            count: formatQuantity(step.from),
            price: formatAmount(step.unitHt),
          })}
        </p>
      ))}
    </div>
  );
}
/** A price for one, to compare packagings. Not a figure anyone pays. */
const cents = (value: string) => round(value, 2);

function OfferText({ offer }: { offer: Offer }) {
  const t = useT();
  const named = useNamed();
  const buy = {
    buy: formatQuantity(offer.buy),
    buyLabel: named(offer.buyLabel, offer.buyLabelAr),
  };
  return <Chip tone="ok">{text()}</Chip>;
  function text() {
    if (offer.kind === 'DISCOUNT') {
      return offer.rate !== null
        ? t('offer.rate', { ...buy, rate: formatRate(offer.rate) })
        : t('offer.amount', { ...buy, amount: formatAmount(offer.amount ?? '0') });
    }
    const free = {
      ...buy,
      free: formatQuantity(offer.free),
      freeLabel: named(offer.freeLabel, offer.freeLabelAr),
    };
    return offer.gift
      ? t('offer.gift', { ...free, gift: named(offer.gift.name, offer.gift.nameAr) })
      : t('offer.free', free);
  }
}
