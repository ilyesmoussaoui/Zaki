export const treasuryErrors = {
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
} as const satisfies Record<string, number>;
