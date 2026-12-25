import { api } from '@zaki/contracts';
import { route, routeOnce, type Route } from '../../platform/kernel/index.js';
import type { CatalogDeps } from './ports.js';
import * as lists from './use-cases/price-lists.js';
import * as products from './use-cases/products.js';
import * as promotions from './use-cases/promotions.js';
import { quote } from './use-cases/quote.js';
import * as reference from './use-cases/reference.js';
import { lookupBarcode, searchProducts } from './use-cases/search.js';

export const routes = (deps: CatalogDeps): Route[] => [
  route(api.units.list, (_, ctx) => reference.listUnits(deps, ctx)),
  routeOnce(api.units.create, ({ body }, ctx, tx) => reference.createUnit(body, ctx, tx)),
  route(api.brands.list, (_, ctx) => reference.listBrands(deps, ctx)),
  routeOnce(api.brands.create, ({ body }, ctx, tx) => reference.createBrand(body, ctx, tx)),
  route(api.productFamilies.list, (_, ctx) => reference.listFamilies(deps, ctx)),
  routeOnce(api.productFamilies.create, ({ body }, ctx, tx) =>
    reference.createFamily(body, ctx, tx),
  ),
  route(api.productFamilies.update, ({ params, body }, ctx) =>
    reference.updateFamily(deps, params.id, body, ctx),
  ),

  route(api.products.list, ({ query }, ctx) => products.listProducts(deps, query, ctx)),
  route(api.products.search, ({ query }, ctx) => searchProducts(deps, query, ctx)),
  route(api.products.get, ({ params }, ctx) => products.getProduct(deps, params.id, ctx)),
  routeOnce(api.products.create, ({ body }, ctx, tx) =>
    products.createProduct(deps, body, ctx, tx),
  ),
  route(api.products.update, ({ params, body }, ctx) =>
    products.updateProduct(deps, params.id, body, ctx),
  ),
  route(api.products.setStatus, ({ params, body }, ctx) =>
    products.setProductStatus(deps, params.id, body, ctx),
  ),
  route(api.barcodes.lookup, ({ params, query }, ctx) =>
    lookupBarcode(deps, params.code, query.clientId, ctx),
  ),

  route(api.priceTiers.list, (_, ctx) => reference.listTiers(deps, ctx)),
  routeOnce(api.priceTiers.create, ({ body }, ctx, tx) => reference.createTier(body, ctx, tx)),
  route(api.priceTiers.update, ({ params, body }, ctx) =>
    reference.updateTier(deps, params.id, body, ctx),
  ),
  route(api.priceLists.list, ({ query }, ctx) => lists.listPriceLists(deps, query, ctx)),
  route(api.priceLists.get, ({ params }, ctx) => lists.getPriceList(deps, params.id, ctx)),
  routeOnce(api.priceLists.create, ({ body }, ctx, tx) =>
    lists.createPriceList(deps, body, ctx, tx),
  ),
  route(api.priceLists.update, ({ params, body }, ctx) =>
    lists.updatePriceList(deps, params.id, body, ctx),
  ),
  route(api.priceLists.items, ({ params, query }, ctx) =>
    lists.listItems(deps, params.id, query, ctx),
  ),
  route(api.priceLists.saveItems, ({ params, body }, ctx) =>
    lists.saveItems(deps, params.id, body, ctx),
  ),

  route(api.promotions.list, ({ query }, ctx) => promotions.listPromotions(deps, query, ctx)),
  routeOnce(api.promotions.create, ({ body }, ctx, tx) =>
    promotions.createPromotion(deps, body, ctx, tx),
  ),
  route(api.promotions.update, ({ params, body }, ctx) =>
    promotions.updatePromotion(deps, params.id, body, ctx),
  ),
  route(api.pricing.quote, ({ body }, ctx) => quote(deps, body, ctx)),
];
