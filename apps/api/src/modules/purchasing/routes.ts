import { api } from '@zaki/contracts';
import { route, routeOnce, type Route } from '../../platform/kernel/index.js';
import type { PurchasingDeps } from './ports.js';
import * as documents from './use-cases/documents.js';
import * as suppliers from './use-cases/suppliers.js';
import { validateDocument } from './use-cases/validate.js';

export const routes = (deps: PurchasingDeps): Route[] => [
  route(api.suppliers.list, ({ query }, ctx) => suppliers.listSuppliers(deps, query, ctx)),
  route(api.suppliers.get, ({ params }, ctx) => suppliers.getSupplier(deps, params.id, ctx)),
  routeOnce(api.suppliers.create, ({ body }, ctx, tx) =>
    suppliers.createSupplier(deps, body, ctx, tx),
  ),
  route(api.suppliers.adopt, ({ params }, ctx) => suppliers.adoptSupplier(deps, params.id, ctx)),
  route(api.suppliers.update, ({ params, body }, ctx) =>
    suppliers.updateSupplier(deps, params.id, body, ctx),
  ),
  route(api.suppliers.statement, ({ params, query }, ctx) =>
    suppliers.supplierStatement(deps, params.id, query, ctx),
  ),
  route(api.suppliers.products, ({ params, query }, ctx) =>
    suppliers.supplierProducts(deps, params.id, query, ctx),
  ),

  route(api.purchaseDocuments.list, ({ query }, ctx) => documents.listDocuments(deps, query, ctx)),
  route(api.purchaseDocuments.get, ({ params }, ctx) =>
    documents.getDocument(deps, params.id, ctx),
  ),
  routeOnce(api.purchaseDocuments.create, ({ body }, ctx, tx) =>
    documents.createDocument(deps, body, ctx, tx),
  ),
  route(api.purchaseDocuments.update, ({ params, body }, ctx) =>
    documents.updateDocument(deps, params.id, body, ctx),
  ),
  route(api.purchaseDocuments.discard, ({ params, body }, ctx) =>
    documents.discardDocument(deps, params.id, body, ctx),
  ),
  routeOnce(api.purchaseDocuments.convert, ({ body }, ctx, tx) =>
    documents.convert(deps, body, ctx, tx),
  ),
  routeOnce(api.purchaseDocuments.validate, ({ params, body }, ctx, tx) =>
    validateDocument(deps, params.id, body.version, ctx, tx),
  ),
];
