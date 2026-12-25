import type { FiscalDz } from './contract.js';
import { numbering } from './numbering.js';
import { rulesetById, rulesetOn } from './rulesets.js';
import { taxEntries } from './tax-entries.js';

export type * from './contract.js';

/** What other modules call while they validate a document. It holds no state. */
export const fiscalDz: FiscalDz = { rulesetOn, rulesetById, ...numbering, ...taxEntries };
