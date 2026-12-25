import type { ApiModule } from '../../platform/kernel/index.js';
import type { ChainSerializer } from '../audit-isca/index.js';
import type { Purchases } from './contract.js';
import type { PurchasingDeps } from './ports.js';
import { routes } from './routes.js';
import { purchaseDocumentSerializer } from './use-cases/chain-serializer.js';
import { importedPurchases } from './use-cases/imports.js';

export type * from './contract.js';
export type * from './ports.js';
export {
  countInvoicesInDraft,
  purchaseDocumentPrint,
  purchaseReader,
} from './use-cases/readers.js';
export { supplierSettlements } from './use-cases/settlement.js';

export interface PurchasingModule {
  readonly module: ApiModule;
  /** For imports, which know their costs and customs taxes better than an invoice does. */
  readonly purchases: Purchases;
  readonly serializers: readonly ChainSerializer[];
}

export const createPurchasing = (deps: PurchasingDeps): PurchasingModule => ({
  module: { name: 'purchasing', routes: routes(deps) },
  purchases: importedPurchases(deps),
  serializers: [purchaseDocumentSerializer],
});
