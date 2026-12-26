import type { portal } from '@zaki/contracts';
import { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  type DossierContext,
  type PortalContext,
} from '../../../platform/kernel/index.js';
import type { ShelfProduct } from '../../catalog-colisage/index.js';
import type { DeskClient } from '../../sales-wholesale/index.js';
import { availabilityOf, offersOf, pricesOf } from '../domain/shelf.js';
import type { OrderPortalDeps } from '../ports.js';
import { readSettings, type PortalRules } from '../repository.js';

type ProductView = z.input<typeof portal.portalProduct>;
type Availability = ProductView['availability'];

const USUAL_DAYS = 180;
const USUAL_COUNT = 24;
const cursorShape = z.tuple([z.string(), z.uuid()]);

export const companyOf = (ctx: PortalContext): DossierContext => ({
  tenantId: ctx.tenantId,
  dossierId: ctx.identity.dossierId,
  userId: null,
  requestId: ctx.requestId,
  now: ctx.now,
  fiscalDate: ctx.fiscalDate,
  entitlements: ctx.entitlements,
});

/** Terms exist as long as the client is one of this company. */
export async function requireClient(
  deps: OrderPortalDeps,
  tx: TenantTx,
  ctx: PortalContext,
): Promise<DeskClient> {
  const client = await deps.desk.client(tx, companyOf(ctx), ctx.identity.clientId);
  if (!client) throw new AppError('auth.unauthenticated');
  return client;
}

/** In words, from the depot an order leaves from. Nothing when the wholesaler hides it. */
export async function availabilities(
  deps: OrderPortalDeps,
  tx: TenantTx,
  d: DossierContext,
  rules: Pick<PortalRules, 'showsAvailability'>,
  products: readonly ShelfProduct[],
): Promise<(product: ShelfProduct) => Availability> {
  if (!rules.showsAvailability || products.length === 0) return () => null;
  const available = await deps.inventory.available(tx, d, {
    warehouseId: await deps.inventory.defaultWarehouse(tx, d),
    productIds: products.map((product) => product.id),
  });
  return (product) => availabilityOf(product, available.get(product.id) ?? '0');
}

async function present(
  deps: OrderPortalDeps,
  tx: TenantTx,
  ctx: PortalContext,
  rules: PortalRules,
  products: readonly ShelfProduct[],
): Promise<ProductView[]> {
  if (products.length === 0) return [];
  const d = companyOf(ctx);
  const client = await requireClient(deps, tx, ctx);
  const { tariffs } = await deps.catalog.tariffsFor(tx, d, {
    date: d.fiscalDate,
    clients: [{ partnerId: ctx.identity.clientId, priceTierId: client.priceTierId }],
    productIds: products.map((product) => product.id),
  });
  const promotions = tariffs[0]?.promotions ?? [];
  const steps = new Map(tariffs[0]?.prices.map((price) => [price.packagingId, price.steps]));
  const giftIds = [...new Set(promotions.flatMap((promotion) => promotion.freeProductId ?? []))];
  const gifts = await deps.catalog.shelf(tx, {
    ids: giftIds,
    hiddenFamilyIds: [],
    limit: giftIds.length,
  });
  const giftOf = new Map(gifts.products.map((gift) => [gift.id, gift]));
  const wordOf = await availabilities(deps, tx, d, rules, products);
  return products.map((product) => {
    const tvaRate = client.tvaRateOf(product.tvaCode);
    return {
      id: product.id,
      sku: product.sku,
      name: product.nameFr,
      nameAr: product.nameAr,
      familyId: product.familyId,
      tvaRate,
      availability: wordOf(product),
      packagings: product.packagings.map((packaging) => ({
        id: packaging.id,
        label: packaging.labelFr,
        labelAr: packaging.labelAr,
        factor: packaging.factor,
        isDefault: packaging.isDefault,
        prices: pricesOf(steps.get(packaging.id) ?? [], tvaRate),
      })),
      offers: offersOf(product, promotions, giftOf),
    };
  });
}

export const families = (deps: OrderPortalDeps, ctx: PortalContext) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { hiddenFamilyIds } = await readSettings(tx, ctx.identity.dossierId);
    const found = await deps.catalog.shelfFamilies(tx, hiddenFamilyIds);
    return {
      items: found.map(({ id, parentId, nameFr, nameAr }) => ({
        id,
        parentId,
        name: nameFr,
        nameAr,
      })),
    };
  });

export const products = (
  deps: OrderPortalDeps,
  query: z.output<typeof portal.portalCatalog.products.query>,
  ctx: PortalContext,
) =>
  deps.db.withTenant(ctx, async (tx) => {
    const rules = await readSettings(tx, ctx.identity.dossierId);
    const page = await deps.catalog.shelf(tx, {
      text: query.q,
      familyId: query.familyId,
      hiddenFamilyIds: rules.hiddenFamilyIds,
      after: query.cursor === undefined ? undefined : decodeCursor(cursorShape, query.cursor),
      limit: query.limit,
    });
    const last = page.products.at(-1);
    return {
      items: await present(deps, tx, ctx, rules, page.products),
      nextCursor: last && page.hasMore ? encodeCursor([last.nameFr, last.id]) : null,
    };
  });

export const usual = (deps: OrderPortalDeps, ctx: PortalContext) =>
  deps.db.withTenant(ctx, async (tx) => {
    const { dossierId, clientId } = ctx.identity;
    const rules = await readSettings(tx, dossierId);
    const from = new Date(`${ctx.fiscalDate}T00:00:00.000Z`);
    from.setUTCDate(from.getUTCDate() - USUAL_DAYS);
    const ids = await deps.desk.usualProducts(tx, companyOf(ctx), clientId, {
      since: from.toISOString().slice(0, 10),
      limit: USUAL_COUNT,
    });
    const shelf = await deps.catalog.shelf(tx, {
      ids,
      hiddenFamilyIds: rules.hiddenFamilyIds,
      limit: USUAL_COUNT,
    });
    const items = await present(deps, tx, ctx, rules, shelf.products);
    return { items: items.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)) };
  });
