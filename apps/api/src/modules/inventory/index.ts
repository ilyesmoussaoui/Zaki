import type { ApiModule } from '../../platform/kernel/index.js';
import type { ChainSerializer } from '../audit-isca/index.js';
import type { StockReader } from '../catalog-colisage/index.js';
import type { Inventory, VanStock } from './contract.js';
import type { InventoryDeps } from './ports.js';
import { routes } from './routes.js';
import { stockOperationSerializer } from './use-cases/chain-serializer.js';
import { sharedCalls } from './use-cases/shared-calls.js';
import { stockReader } from './use-cases/stock-reader.js';
import { vanStock } from './use-cases/van-stock.js';

export type * from './contract.js';
export type * from './ports.js';
export { multiWarehousePreflight } from './use-cases/preflight.js';
export { stockTransferPrint } from './use-cases/print.js';
export { provisionInventory } from './use-cases/provision.js';

export interface InventoryModule {
  readonly module: ApiModule;
  /** For sales, purchasing and imports. */
  readonly inventory: Inventory;
  /** For the van module. */
  readonly vanStock: VanStock;
  /** For the catalogue, which sits below this module. */
  readonly stock: StockReader;
  readonly serializers: readonly ChainSerializer[];
}

export const createInventory = (deps: InventoryDeps): InventoryModule => ({
  module: { name: 'inventory', routes: routes(deps) },
  inventory: sharedCalls(deps),
  vanStock: vanStock(deps),
  stock: stockReader,
  serializers: [stockOperationSerializer],
});
