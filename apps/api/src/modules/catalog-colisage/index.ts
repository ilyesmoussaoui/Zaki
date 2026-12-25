import type { ApiModule } from '../../platform/kernel/index.js';
import type { CatalogDeps } from './ports.js';
import { routes } from './routes.js';

export * from './domain/decimal.js';
export { ancestry, marginOf, type Margin, type MarginStatus } from './domain/margin.js';
export { toBaseQuantity } from './domain/packaging.js';
export { lineNet, type FreeUnits, type PricedLine, type PriceRule } from './domain/pricing.js';
export type * from './ports.js';
export {
  familyTree,
  findPackagings,
  findProducts,
  matchesText,
  type PackagingRow,
  type ProductRow,
} from './repository.js';
export { provisionCatalog } from './use-cases/provision.js';
export { resolveLines, type PriceRequest, type ResolvedLine } from './use-cases/quote.js';

/** Other layers come in through ports, so nothing here knows who implements them. */
export const createCatalog = (deps: CatalogDeps): ApiModule => ({
  name: 'catalog-colisage',
  routes: routes(deps),
});
