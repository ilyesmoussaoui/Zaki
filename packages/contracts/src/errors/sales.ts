export const salesErrors = {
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
  'sales.bl_authorization_missing': 409,
  'sales.recap_month_open': 409,
  'sales.already_paid': 409,
  'sales.recap_nothing_to_invoice': 409,
  'sales.tax_exemption_missing': 409,
} as const satisfies Record<string, number>;
