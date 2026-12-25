import { resolvePrice, type PriceSource } from '@zaki/fiscal-engine';
import type { TenantTx } from '../../../platform/database/index.js';
import type { Tariff, TariffRequest, Tariffs } from '../contract.js';
import { D, text4, type Exact } from '../domain/decimal.js';
import { ancestry } from '../domain/margin.js';
import * as repo from '../repository.js';
import { freeUnitsOpen } from './promotions.js';
import { priceSources, type Working } from './quote.js';

/**
 * Prices worked out ahead, for a device that will be without network. Clients who pay the same
 * share one tariff: most of them have neither a list nor a promotion of their own.
 */
export async function tariffsFor(
  tx: TenantTx,
  ctx: Working,
  { date, clients, productIds }: TariffRequest,
): Promise<Tariffs> {
  const products = (await repo.findProducts(tx, productIds)).filter((p) => p.status === 'ACTIVE');
  const families = await repo.familyTree(tx);
  const special = await repo.clientsWithOwnTerms(
    tx,
    date,
    clients.map((client) => client.partnerId),
  );
  const tariffs = new Map<string, Tariff>();
  const tariffOf = new Map<string, string>();
  for (const { partnerId, priceTierId } of clients) {
    const clientId = special.has(partnerId) ? partnerId : null;
    const id = clientId === null ? `tier:${priceTierId ?? 'base'}` : `client:${clientId}`;
    tariffOf.set(partnerId, id);
    if (tariffs.has(id)) continue;
    const filter = { clientId, tierId: priceTierId, date };
    const sourcesOf = await priceSources(tx, { ...filter, productIds: products.map((p) => p.id) });
    const promotions = (await repo.applicablePromotions(tx, filter)).filter(
      (p) => p.kind !== 'FREE_UNITS' || freeUnitsOpen(ctx),
    );
    tariffs.set(id, {
      id,
      prices: products.flatMap((product) => {
        const sources = sourcesOf(product.id);
        return product.productPackagings.flatMap((k) => {
          const steps = stepsOf(sources, { id: k.id, baseQuantity: D(k.baseQuantity) });
          return steps.length === 0 ? [] : [{ packagingId: k.id, steps }];
        });
      }),
      promotions: await expand(tx, promotions, products, families),
    });
  }
  return { tariffs: [...tariffs.values()], tariffOf };
}

/**
 * The price changes only where some row of some list starts to apply, so it is enough to ask for
 * it at each of these quantities.
 */
function stepsOf(
  sources: readonly PriceSource[],
  asked: { readonly id: string; readonly baseQuantity: Exact },
): Tariff['prices'][number]['steps'] {
  const starts = new Map<string, Exact>();
  for (const row of sources.flatMap((source) => source.rows)) {
    const start = row.minQuantity.mul(row.packaging.baseQuantity).div(asked.baseQuantity);
    // Rounded up: just under the threshold, the lower step still applies.
    const quantity = start.toDecimalPlaces(4, 2);
    starts.set(text4(quantity), quantity);
  }
  const steps: Tariff['prices'][number]['steps'][number][] = [];
  for (const [minQuantity, quantity] of [...starts].sort(([, a], [, b]) => a.cmp(b))) {
    const price = resolvePrice(sources, asked, quantity);
    if (!price) continue;
    const step = {
      minQuantity,
      unitPriceHt: text4(price.unitPriceHt),
      discountRate: text4(price.volumeDiscountRate),
      priceListItemId: price.priceListItemId,
    };
    if (steps.at(-1)?.priceListItemId !== step.priceListItemId) steps.push(step);
  }
  return steps;
}

/** One row per product, with the free goods spelled out, so the device needs no family tree. */
async function expand(
  tx: TenantTx,
  promotions: readonly repo.PromotionRow[],
  products: readonly repo.ProductRow[],
  families: ReadonlyMap<string, repo.FamilyFacts>,
): Promise<Tariff['promotions']> {
  const gifts = await repo.findProducts(
    tx,
    promotions.flatMap((p) => p.promotionRules.flatMap((rule) => rule.freeProductId ?? [])),
  );
  const giftBase = new Map(
    gifts.map((p) => [p.id, p.productPackagings.find((k) => k.level === 'BASE')?.id ?? null]),
  );
  return promotions.flatMap((promotion) =>
    promotion.promotionRules.flatMap((rule) =>
      products
        .filter(
          (p) =>
            p.id === rule.productId ||
            (rule.familyId !== null && ancestry(p.familyId, families).includes(rule.familyId)),
        )
        .map((product) => {
          const base = product.productPackagings.find((k) => k.level === 'BASE')?.id ?? null;
          const isFree = promotion.kind === 'FREE_UNITS';
          return {
            id: promotion.id,
            kind: promotion.kind,
            productId: product.id,
            packagingId: rule.packagingId,
            buyQuantity: text4(D(rule.buyQuantity)),
            freeProductId: isFree ? (rule.freeProductId ?? product.id) : null,
            freePackagingId: !isFree
              ? null
              : (rule.freePackagingId ??
                (rule.freeProductId
                  ? (giftBase.get(rule.freeProductId) ?? null)
                  : (rule.packagingId ?? base))),
            freeQuantity: rule.freeQuantity && text4(D(rule.freeQuantity)),
            discountValue: rule.discountValue && text4(D(rule.discountValue)),
            isRepeatable: rule.isRepeatable,
          };
        }),
    ),
  );
}
