import { coreErrorMessages } from './core.js';
import { catalogErrorMessages } from './catalog.js';
import { inventoryErrorMessages } from './inventory.js';
import { purchasingErrorMessages } from './purchasing.js';
import { importsErrorMessages } from './imports.js';
import { salesErrorMessages } from './sales.js';
import { treasuryErrorMessages } from './treasury.js';
import { commissionErrorMessages } from './commissions.js';
import { fiscalErrorMessages } from './fiscal.js';
import { printingErrorMessages } from './printing.js';
import { payrollErrorMessages } from './payroll.js';
import { accountingErrorMessages } from './accounting.js';
import { vansErrorMessages } from './vans.js';
import { reportsErrorMessages } from './reports.js';
import { portalErrorMessages } from './portal.js';
import { nodesErrorMessages } from './nodes.js';

/** One file per area, matching packages/contracts/src/errors. A code without a text does not compile. */
export const errorsFr = {
  ...coreErrorMessages.fr,
  ...catalogErrorMessages.fr,
  ...inventoryErrorMessages.fr,
  ...purchasingErrorMessages.fr,
  ...importsErrorMessages.fr,
  ...salesErrorMessages.fr,
  ...treasuryErrorMessages.fr,
  ...commissionErrorMessages.fr,
  ...fiscalErrorMessages.fr,
  ...printingErrorMessages.fr,
  ...payrollErrorMessages.fr,
  ...accountingErrorMessages.fr,
  ...vansErrorMessages.fr,
  ...reportsErrorMessages.fr,
  ...nodesErrorMessages.fr,
  ...portalErrorMessages.fr,
} as const;
export const errorsAr = {
  ...coreErrorMessages.ar,
  ...catalogErrorMessages.ar,
  ...inventoryErrorMessages.ar,
  ...purchasingErrorMessages.ar,
  ...importsErrorMessages.ar,
  ...salesErrorMessages.ar,
  ...treasuryErrorMessages.ar,
  ...commissionErrorMessages.ar,
  ...fiscalErrorMessages.ar,
  ...printingErrorMessages.ar,
  ...payrollErrorMessages.ar,
  ...accountingErrorMessages.ar,
  ...vansErrorMessages.ar,
  ...reportsErrorMessages.ar,
  ...nodesErrorMessages.ar,
  ...portalErrorMessages.ar,
} as const;
