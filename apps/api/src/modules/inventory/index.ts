import type { ApiModule } from '../../platform/kernel/index.js';
import type { StockReader } from '../catalog-colisage/index.js';
import type { Inventory, VanStock } from './contract.js';
import type { InventoryDeps } from './ports.js';
import { routes } from './routes.js';
import { announceExpiringLots } from './use-cases/lots/expiry-alerts.js';
import { sharedCalls } from './use-cases/shared-calls.js';
import { stockReader, stockValueOn } from './use-cases/stock-reader.js';
import { vanStock } from './use-cases/van-stock.js';

export type * from './contract.js';
export type * from './ports.js';
<<<<<<< HEAD
export { multiWarehousePreflight } from './use-cases/preflight.js';
=======
export {
  depositsPreflight,
  lotsPreflight,
  multiWarehousePreflight,
} from './use-cases/preflight.js';
export { packagingDeposits } from './use-cases/deposits/documents.js';
export { createPackagingDeposits } from './use-cases/deposits/index.js';
>>>>>>> origin/main
export { stockTransferPrint } from './use-cases/print.js';
export { stockOperationSerializer } from './use-cases/chain-serializer.js';
export { stockValueOn };
export { provisionInventory } from './use-cases/provision.js';

export interface InventoryModule {
  readonly module: ApiModule;
  /** For sales, purchasing and imports. */
  readonly inventory: Inventory;
  /** For the van module. */
  readonly vanStock: VanStock;
  /** For the catalogue, which sits below this module. */
  readonly stock: StockReader;
}

export const createInventory = ({ watch, ...deps }: InventoryDeps): InventoryModule => ({
  module: {
    name: 'inventory',
    routes: routes(deps),
    ...(watch && {
      jobs: [
        {
          name: 'inventory.announce-expiring-lots',
          everySeconds: 3600,
          run: (now: Date) => announceExpiringLots(deps, watch, now),
        },
      ],
    }),
  },
  inventory: sharedCalls(deps),
  vanStock: vanStock(deps),
  stock: stockReader,
});
