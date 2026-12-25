import { z } from 'zod';

/** Stable error codes and their HTTP status. The interface translates `errors.<code>`. */
export const ERRORS = {
  'request.invalid': 400,
  'request.idempotency_key_required': 400,
  'auth.unauthenticated': 401,
  'auth.invalid_credentials': 401,
  'auth.forbidden': 403,
  'auth.password_change_required': 403,
  'auth.approval_invalid': 403,
  'auth.temporary_password_expired': 403,
  /** The actor would manage someone, or hand out a right, above their own rights. */
  'auth.rights_exceeded': 403,
  'auth.last_owner': 409,
  'tenant.read_only': 403,
  'resource.not_found': 404,
  'request.idempotency_key_reused': 409,
  'request.in_progress': 409,
  'resource.version_conflict': 409,
  'resource.already_exists': 409,
  'resource.in_use': 409,
  'resource.invalid_state': 409,
  'quota.exceeded': 409,
  'entitlements.preview_stale': 409,
  'entitlements.preflight_blocked': 409,
  'entitlements.dependency_missing': 409,
  'entitlements.module_not_available': 409,
  'license.invalid': 409,
  'license.clock_rollback': 409,
  'fiscal.ruleset_missing': 409,
  'fiscal.ruleset_overlap': 409,
  'fiscal.ruleset_invalid': 409,
  'fiscal.ruleset_not_approved': 409,
  /** Whoever wrote a legal ruleset cannot also approve it. */
  'fiscal.ruleset_self_approval': 409,
  'billing.period_not_payable': 409,
  'billing.price_missing': 409,
  /** `params`: limit, exposureAfter. `approvable` when a supervisor can let it pass. */
  'sales.credit_limit_exceeded': 409,
  'sales.client_blocked': 409,
  'sales.client_overdue': 409,
  /** `params.missing`: the identity fields the law needs on this document, comma-separated. */
  'sales.client_identity_incomplete': 409,
  'sales.client_unverified': 409,
  /** `params`: lineNo, marginRate, minimum. */
  'sales.margin_below_minimum': 409,
  /** `params`: lineNo, unitPriceHt, resolvedPriceHt. */
  'sales.price_override': 409,
  /** The server's total differs from the one on the screen. `params`: expected, actual. */
  'sales.total_changed': 409,
  /** `params`: lineNo, remaining. */
  'sales.quantity_exceeds_source': 409,
  'sales.document_empty': 409,
  'sales.date_before_last': 409,
  'sales.bl_authorization_missing': 409,
  'sales.recap_month_open': 409,
  'sales.recap_nothing_to_invoice': 409,
  'sales.tax_exemption_missing': 409,
  /** The cashbox or account does not hold enough. `available`. */
  'treasury.insufficient_funds': 409,
  /** An earlier day must be closed first. `businessDate`. */
  'treasury.closing_overdue': 409,
  /** The day is closed or has not begun. */
  'treasury.day_not_open': 409,
  /** The books changed after the preview. `expected`. */
  'treasury.expected_changed': 409,
  /** `difference`. */
  'treasury.difference_reason_required': 409,
  /** The server finds another total than the screen. `total`. */
  'treasury.total_changed': 409,
  /** More than the item still owes, or than the payment still holds. `left`. */
  'treasury.over_allocated': 409,
  /** Cash for a supplier invoice above the legal limit. `limit`, `documentTotal`. */
  'treasury.cash_limit_reason_required': 409,
  'request.rate_limited': 429,
  'server.unexpected': 500,
  'server.unavailable': 503,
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
