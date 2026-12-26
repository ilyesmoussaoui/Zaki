import type { Catalog, ProductFacts } from '../contract.js';
import { text4 } from '../domain/decimal.js';
import { minimumMargin } from '../domain/margin.js';
import type { CatalogDeps } from '../ports.js';
import { amountOrNull } from '../presenter.js';
import * as repo from '../repository.js';
import { notFound } from '../support.js';
import { resolveLines } from './quote.js';
import { shelf, shelfFamilies } from './shelf.js';
import { tariffsFor } from './tariffs.js';

type Families = Awaited<ReturnType<typeof repo.familyTree>>;
const factsOf = (row: repo.ProductRow, families: Families): ProductFacts => ({
  id: row.id,
  sku: row.sku,
  kind: row.kind,
  nameFr: row.nameFr,
  nameAr: row.nameAr,
  tvaCode: row.tvaCode,
  tracksLots: row.tracksLots,
  minMarginRate: amountOrNull(
    minimumMargin(row.minMarginRate?.toFixed(4) ?? null, row.familyId, families),
  ),
  archived: row.status === 'ARCHIVED',
  packagings: row.productPackagings.map((k) => ({
    id: k.id,
    labelFr: k.nameFr,
    labelAr: k.nameAr,
    factor: k.baseQuantity.toFixed(8),
    isBase: k.level === 'BASE',
  })),
});

/** The calls of contract.ts. */
export const sharedCalls = (deps: CatalogDeps): Catalog => ({
  async products(tx, ids) {
    const rows = await repo.findProducts(tx, ids);
    const families = await repo.familyTree(tx);
    const facts = new Map(rows.map((row) => [row.id, factsOf(row, families)]));
    if (ids.some((id) => !facts.has(id))) throw notFound();
    return facts;
  },

  shelf,
  shelfFamilies,
  tariffsFor,

  async price(tx, ctx, request) {
    const lines = await resolveLines(deps, tx, ctx, {
      clientId: request.partnerId,
      tierId: request.priceTierId,
      date: request.date,
      lines: request.lines.map((line) => ({ ...line, quantity: line.packagingQuantity })),
    });
    const keyed = lines.map((line, index) => ({ line, key: request.lines[index]?.key ?? '' }));
    return {
      lines: keyed.map(({ line, key }) => ({
        key,
        unitPriceHt: line.unitPriceHt && text4(line.unitPriceHt),
        discountRate: text4(line.discountRate),
        rule: line.rule === 'OVERRIDE' ? 'NONE' : line.rule,
        priceListItemId: line.priceListItemId,
        promotionId: line.promotionId,
      })),
      freeGoods: keyed.flatMap(({ line: { freeUnits }, key }) =>
        freeUnits
          ? [
              {
                forKey: key,
                promotionId: freeUnits.promotionId,
                productId: freeUnits.productId,
                packagingId: freeUnits.packagingId,
                packagingQuantity: text4(freeUnits.quantity),
              },
            ]
          : [],
      ),
    };
  },
});
