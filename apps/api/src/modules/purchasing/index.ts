import type { ApiModule } from '../../platform/kernel/index.js';
import type { PurchasingDeps } from './ports.js';
import { routes } from './routes.js';

export type * from './ports.js';
export {
  countInvoicesInDraft,
  purchaseDeclarationCheck,
  purchaseDocumentPrint,
  purchaseReader,
} from './use-cases/readers.js';
export { purchaseDocumentSerializer } from './use-cases/chain-serializer.js';
export { supplierSettlements } from './use-cases/settlement.js';

export interface PurchasingModule {
  readonly module: ApiModule;
}

export const createPurchasing = (deps: PurchasingDeps): PurchasingModule => ({
  module: { name: 'purchasing', routes: routes(deps) },
});
