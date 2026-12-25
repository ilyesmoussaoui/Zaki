import type { TenantTx } from '../../platform/database/index.js';
import type { DossierContext } from '../../platform/kernel/index.js';
import type { Partners } from './contract.js';
import * as partners from './repository/partners.js';
import { sideBalanceOn } from './repository/ledger.js';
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

/** What all clients owe at the end of a day, less their advances. Compared with the accounts. */
export const customerBalanceOn = (tx: TenantTx, ctx: DossierContext, asOf: string) =>
  sideBalanceOn(tx, ctx, 'CUSTOMER', asOf);
/** What the company owes its suppliers at the end of a day, less its advances. */
export const supplierBalanceOn = (tx: TenantTx, ctx: DossierContext, asOf: string) =>
  sideBalanceOn(tx, ctx, 'SUPPLIER', asOf);
