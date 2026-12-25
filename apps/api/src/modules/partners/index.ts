import type { Partners } from './contract.js';
import * as partners from './repository/partners.js';
import { directory } from './use-cases/directory.js';
import { createLedger, type SettlementListeners } from './use-cases/ledger.js';

export type * from './contract.js';
export type { SettlementListeners };
export { age, agingView, type Aging } from './domain/aging.js';
export { normaliseIdentifier } from './domain/identifiers.js';
export { matching } from './repository/partners.js';

/** `listeners`: sales follows its invoices and purchasing its own. app.ts passes both. */
export const createPartners = (listeners: SettlementListeners): Partners => ({
  identity: partners.readIdentity,
  exemptionOn: partners.findExemption,
  summaries: partners.summaries,
  search: partners.search,
  directory,
  ledger: createLedger(listeners),
});
