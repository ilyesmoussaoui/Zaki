import type { ApiModule } from '../../platform/kernel/index.js';
import type { ChainSerializer } from '../audit-isca/index.js';
import type { PurchasingDeps } from './ports.js';
import { routes } from './routes.js';
import { purchaseDocumentSerializer } from './use-cases/chain-serializer.js';

export type * from './ports.js';
export {
  countInvoicesInDraft,
  purchaseDocumentPrint,
  purchaseReader,
} from './use-cases/readers.js';
export { supplierSettlements } from './use-cases/settlement.js';

export interface PurchasingModule {
  readonly module: ApiModule;
  readonly serializers: readonly ChainSerializer[];
}

export const createPurchasing = (deps: PurchasingDeps): PurchasingModule => ({
  module: { name: 'purchasing', routes: routes(deps) },
  serializers: [purchaseDocumentSerializer],
});
