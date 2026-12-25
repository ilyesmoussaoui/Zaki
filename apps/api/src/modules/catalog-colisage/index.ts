import type { ApiModule } from '../../platform/kernel/index.js';
import type { Catalog } from './contract.js';
import type { CatalogDeps } from './ports.js';
import { routes } from './routes.js';
import { sharedCalls } from './use-cases/shared-calls.js';

export type * from './contract.js';
export type * from './ports.js';
export * from './domain/decimal.js';
export { ancestry, marginOf } from './domain/margin.js';
export { toBaseQuantity } from './domain/packaging.js';
export { familyTree, findProducts, matchesText, type ProductRow } from './repository.js';
export { provisionCatalog } from './use-cases/provision.js';
export { tvaRatesFrom } from './use-cases/tva-rates.js';
export * from './support.js';

/** Other layers come in through ports, so nothing here knows who implements them. */
export const createCatalog = (
  deps: CatalogDeps,
): { readonly module: ApiModule; readonly catalog: Catalog } => ({
  module: { name: 'catalog-colisage', routes: routes(deps) },
  catalog: sharedCalls(deps),
});
