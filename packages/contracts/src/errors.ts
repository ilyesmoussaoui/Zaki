import { z } from 'zod';
import { coreErrors } from './errors/core.js';
import { catalogErrors } from './errors/catalog.js';
import { inventoryErrors } from './errors/inventory.js';
import { purchasingErrors } from './errors/purchasing.js';
import { importsErrors } from './errors/imports.js';
import { salesErrors } from './errors/sales.js';
import { treasuryErrors } from './errors/treasury.js';
import { commissionErrors } from './errors/commissions.js';
import { fiscalErrors } from './errors/fiscal.js';
import { printingErrors } from './errors/printing.js';
import { payrollErrors } from './errors/payroll.js';
import { accountingErrors } from './errors/accounting.js';
import { vansErrors } from './errors/vans.js';
import { reportsErrors } from './errors/reports.js';
import { nodesErrors } from './errors/nodes.js';
import { portalErrors } from './errors/portal.js';

/** Stable error codes and their HTTP status. The interface translates `errors.<code>`. */
export const ERRORS = {
  ...coreErrors,
  ...catalogErrors,
  ...inventoryErrors,
  ...purchasingErrors,
  ...importsErrors,
  ...salesErrors,
  ...treasuryErrors,
  ...commissionErrors,
  ...fiscalErrors,
  ...printingErrors,
  ...payrollErrors,
  ...accountingErrors,
  ...vansErrors,
  ...reportsErrors,
  ...nodesErrors,
  ...portalErrors,
} as const;
export type ErrorCode = keyof typeof ERRORS;

/** RFC 9457. `params` fill the translated message. */
export const problem = z.object({
  type: z.string(),
  status: z.int(),
  code: z.enum(Object.keys(ERRORS) as [ErrorCode, ...ErrorCode[]]),
  params: z.record(z.string(), z.union([z.string(), z.number(), z.null()])).optional(),
  /** Field errors: path such as `lines.2.quantity`, and a translation code. */
  fields: z.array(z.object({ path: z.string(), code: z.string() })).optional(),
  /** Permission whose holder can approve the action with a PIN. */
  approvable: z.string().optional(),
  requestId: z.string().optional(),
});
export type Problem = z.infer<typeof problem>;

export const HEADERS = {
  entitlementsVersion: 'x-entitlements-version',
  idempotencyKey: 'idempotency-key',
  requestId: 'x-request-id',
  approval: 'x-approval',
  /** The company the user is working in. Checked against the user's rights. */
  dossier: 'x-dossier-id',
} as const;
