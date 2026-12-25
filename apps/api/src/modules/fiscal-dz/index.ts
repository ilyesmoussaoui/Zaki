export { allocateNumber, type LegalNumber, type NumberedDocument } from './numbering.js';
export type { DossierScope } from './ports.js';
export { rulesetById, rulesetFor, type LegalRuleset } from './rulesets.js';
export {
  recordTaxEntries,
  type NewTaxEntry,
  type PartnerSnapshot,
  type RecordedTaxEntry,
} from './tax-entries.js';
export type { NonDeductibleReason } from './domain/tax-point.js';
