import { isOpen, type api } from '@zaki/contracts';
import type { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import type { TenantContext } from '../../../platform/kernel/index.js';
import { D, ONE, text4, type Exact } from '../domain/decimal.js';
import { ancestry, marginOf, minimumMargin, type Margin } from '../domain/margin.js';
import { toBaseQuantity } from '../domain/packaging.js';
import {
  priceLine,
  type PricedLine,
  type PriceSource,
  type PromotionOffer,
} from '@zaki/fiscal-engine';
import type { CatalogDeps } from '../ports.js';
import * as repo from '../repository.js';
import { invalidField } from '../support.js';
import { freeUnitsOpen } from './promotions.js';

export interface LineToPrice {
  readonly productId: string;
  readonly packagingId: string;
  readonly quantity: string;
  readonly unitPriceHt?: string | undefined;
  readonly discountRate?: string | undefined;
}
export interface LinesToPrice {
  readonly clientId: string | null;
  readonly tierId: string | null;
  readonly date: string;
  readonly lines: readonly LineToPrice[];
}
/** A request, or another module working in one company. */
export type Working = Pick<TenantContext, 'tenantId' | 'dossierId' | 'entitlements'>;
/** Everything sales needs to build a line. Figures are exact, not yet text. */
export interface ResolvedLine extends PricedLine {
  readonly product: repo.ProductRow;
  readonly packaging: repo.PackagingRow;
  readonly quantity: Exact;
  readonly baseQuantity: Exact;
  readonly tvaRate: string | null;
  readonly pmp: Exact | null;
  readonly minMarginRate: Exact | null;
  readonly margin: Margin;
  /** The tenant's flag says that this margin needs an approval. */
  readonly marginBlocks: boolean;
}

/**
 * Prices every line of a document together. Used by the quote endpoint and, inside the validating
 * transaction, by sales: both therefore get the same dinar.
 */
export async function resolveLines(
  deps: CatalogDeps,
  tx: TenantTx,
  ctx: Working,
  request: LinesToPrice,
): Promise<ResolvedLine[]> {
  const { clientId, tierId, date, lines } = request;
  const products = await repo.findProducts(
    tx,
    lines.map((line) => line.productId),
  );
  const byId = new Map(products.map((row) => [row.id, row]));
  const families = await repo.familyTree(tx);
  const sourcesOf = await priceSources(tx, {
    clientId,
    date,
    tierId,
    productIds: [...byId.keys()],
  });
  const promotions = (await repo.applicablePromotions(tx, { date, clientId, tierId })).filter(
    (p) => p.kind !== 'FREE_UNITS' || freeUnitsOpen(ctx),
  );
  const offersOf = await promotionOffers(tx, promotions, families);
  const rates = await deps.tva.on(tx, date);
  const given = promotions.flatMap((p) => p.promotionRules.flatMap((r) => r.freeProductId ?? []));
  const costs = await deps.stock.costs(tx, ctx, [...new Set([...byId.keys(), ...given])]);

  return lines.map((line, index) => {
    const product = byId.get(line.productId);
    if (!product || product.status !== 'ACTIVE') {
      throw invalidField(`lines.${index}.productId`, product ? 'not_for_sale' : 'unknown');
    }
    const packaging = product.productPackagings.find((row) => row.id === line.packagingId);
    if (!packaging) throw invalidField(`lines.${index}.packagingId`, 'unknown');
    const quantity = D(line.quantity);
    if (!quantity.gt(0)) throw invalidField(`lines.${index}.quantity`, 'not_positive');
    if (line.discountRate !== undefined && D(line.discountRate).gt(100)) {
      throw invalidField(`lines.${index}.discountRate`, 'over_100');
    }
    const asked = { id: packaging.id, baseQuantity: D(packaging.baseQuantity) };
    const baseQuantity = toBaseQuantity(quantity, asked, product.baseUnit);
    if (baseQuantity === null) throw invalidField(`lines.${index}.quantity`, 'not_whole');
    const priced = priceLine({
      asked,
      quantity,
      sources: sourcesOf(product.id),
      offers: offersOf(product, asked),
      typed: {
        ...(line.unitPriceHt === undefined ? {} : { unitPriceHt: D(line.unitPriceHt) }),
        ...(line.discountRate === undefined ? {} : { discountRate: D(line.discountRate) }),
      },
    });
    const pmp = costs.get(product.id) ?? null;
    const minMarginRate = minimumMargin(
      product.minMarginRate?.toFixed(4) ?? null,
      product.familyId,
      families,
    );
    const margin = marginOf({
      lineHt: priced.lineHt,
      cost: costOf(costs, product.id, baseQuantity, priced.freeUnits),
      minimum: minMarginRate,
    });
    return {
      ...priced,
      product,
      packaging,
      quantity,
      baseQuantity,
      tvaRate: rates.get(product.tvaCode) ?? null,
      pmp,
      minMarginRate,
      margin,
      marginBlocks:
        isOpen({ flag: 'enforce_pmp_min_margin' }, ctx.entitlements) &&
        (margin.status === 'BELOW_COST' || margin.status === 'BELOW_MINIMUM'),
    };
  });
}

function costOf(
  costs: ReadonlyMap<string, Exact>,
  productId: string,
  baseQuantity: Exact,
  free: PricedLine['freeUnits'],
): Exact | null {
  const own = costs.get(productId) ?? null;
  if (own === null) return null;
  const sold = baseQuantity.mul(own);
  if (!free) return sold;
  const gift = costs.get(free.productId) ?? null;
  return gift === null ? null : sold.plus(free.baseQuantity.mul(gift));
}

/** Negotiated lists first, then the client's tier, then the base tier. Newest list first in each. */
export async function priceSources(
  tx: TenantTx,
  filter: {
    clientId: string | null;
    date: string;
    tierId: string | null;
    productIds: readonly string[];
  },
): Promise<(productId: string) => PriceSource[]> {
  const base = await tx.priceTier.findFirst({ orderBy: [{ position: 'desc' }, { code: 'desc' }] });
  const tierIds = [filter.tierId, base?.id ?? null].filter((id): id is string => id !== null);
  const lists = await repo.applicableLists(tx, { ...filter, tierIds });
  const ruleOf = (list: repo.PriceListRows): PriceSource['rule'] =>
    list.kind === 'CLIENT' ? 'CLIENT' : list.tierId === filter.tierId ? 'TIER' : 'BASE';
  const order = { CLIENT: 0, TIER: 1, BASE: 2 } as const;
  const ranked = lists
    .map((list) => ({ list, rule: ruleOf(list) }))
    .sort((a, b) => order[a.rule] - order[b.rule]);
  return (productId) =>
    ranked.map(({ list, rule }) => ({
      rule,
      priceListId: list.id,
      rows: list.items
        .filter((item) => item.productId === productId)
        .map((item) => ({
          id: item.id,
          packaging: { id: item.packaging.id, baseQuantity: D(item.packaging.baseQuantity) },
          minQuantity: D(item.minQuantity),
          unitPriceHt: D(item.unitPriceHt),
          discountRate: D(item.discountRate),
        })),
    }));
}

async function promotionOffers(
  tx: TenantTx,
  promotions: readonly repo.PromotionRow[],
  families: ReadonlyMap<string, repo.FamilyFacts>,
) {
  const rules = promotions.flatMap((p) => p.promotionRules.map((rule) => ({ rule, kind: p.kind })));
  const packagings = await repo.findPackagings(
    tx,
    rules.flatMap(({ rule }) => [rule.packagingId ?? [], rule.freePackagingId ?? []].flat()),
  );
  const sizes = new Map(packagings.map((row) => [row.id, D(row.baseQuantity)]));
  const giftIds = rules.flatMap(({ rule }) =>
    rule.freeProductId && !rule.freePackagingId ? [rule.freeProductId] : [],
  );
  const bases = new Map(
    (
      await tx.productPackaging.findMany({ where: { productId: { in: giftIds }, level: 'BASE' } })
    ).map((row) => [row.productId, row.id]),
  );
  return (product: repo.ProductRow, asked: { id: string; baseQuantity: Exact }) => {
    const lineage = new Set(ancestry(product.familyId, families));
    return rules
      .filter(({ rule }) => rule.productId === product.id || lineage.has(rule.familyId ?? ''))
      .map(({ rule, kind }): PromotionOffer => {
        const counted = rule.packagingId ? (sizes.get(rule.packagingId) ?? ONE) : ONE;
        const base = product.productPackagings.find((row) => row.level === 'BASE');
        // Free goods come in the packaging that is counted: ten cartons bought, one carton free.
        const [productId, packagingId, packagingBase] = rule.freeProductId
          ? [
              rule.freeProductId,
              rule.freePackagingId ?? bases.get(rule.freeProductId) ?? null,
              rule.freePackagingId ? (sizes.get(rule.freePackagingId) ?? ONE) : ONE,
            ]
          : [
              product.id,
              rule.freePackagingId ?? rule.packagingId ?? base?.id ?? asked.id,
              rule.freePackagingId ? (sizes.get(rule.freePackagingId) ?? ONE) : counted,
            ];
        return {
          promotionId: rule.promotionId,
          kind,
          countedBase: counted,
          buyQuantity: D(rule.buyQuantity),
          isRepeatable: rule.isRepeatable,
          discountValue: rule.discountValue === null ? null : D(rule.discountValue),
          free:
            rule.freeQuantity === null || packagingId === null
              ? null
              : { productId, packagingId, packagingBase, quantity: D(rule.freeQuantity) },
        };
      });
  };
}

/** The client and the tier it buys at, for requests that name a client only. */
export async function termsOf(
  deps: CatalogDeps,
  tx: TenantTx,
  ctx: TenantContext,
  clientId: string | null,
): Promise<{ clientId: string | null; tierId: string | null }> {
  if (clientId === null) return { clientId, tierId: null };
  const terms = await deps.clients.read(tx, ctx, clientId);
  if (!terms) throw invalidField('clientId', 'unknown');
  return { clientId, tierId: terms.priceTierId };
}

export async function quote(
  deps: CatalogDeps,
  input: z.output<typeof api.pricing.quote.body>,
  ctx: TenantContext,
): Promise<z.input<typeof api.pricing.quote.response>> {
  const lines = await deps.db.withTenant(ctx, async (tx) =>
    resolveLines(deps, tx, ctx, {
      ...(await termsOf(deps, tx, ctx, input.clientId ?? null)),
      date: input.date ?? ctx.fiscalDate,
      lines: input.lines,
    }),
  );
  const seesCost = ctx.can('inventory.cost.read');
  return {
    lines: lines.map((line, index) => ({
      index,
      productId: line.product.id,
      packagingId: line.packaging.id,
      quantity: text4(line.quantity),
      baseQuantity: text4(line.baseQuantity),
      unitPriceHt: line.unitPriceHt && text4(line.unitPriceHt),
      rule: line.rule,
      priceListId: line.priceListId,
      discountRate: text4(line.discountRate),
      volumeDiscountRate: text4(line.volumeDiscountRate),
      promotionId: line.promotionId,
      lineHt: line.lineHt && text4(line.lineHt),
      tvaCode: line.product.tvaCode,
      tvaRate: line.tvaRate,
      freeUnits: line.freeUnits && {
        promotionId: line.freeUnits.promotionId,
        productId: line.freeUnits.productId,
        packagingId: line.freeUnits.packagingId,
        quantity: text4(line.freeUnits.quantity),
        baseQuantity: text4(line.freeUnits.baseQuantity),
      },
      margin: line.margin.status,
      marginBlocks: line.marginBlocks,
      cost:
        seesCost && line.pmp
          ? {
              pmp: text4(line.pmp),
              marginRate: line.margin.rate && text4(line.margin.rate),
              minMarginRate: line.minMarginRate && text4(line.minMarginRate),
            }
          : null,
    })),
  };
}
