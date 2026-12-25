export const accountingErrors = {
  /** Debit and credit differ. `debit`, `credit`. */
  'accounting.unbalanced': 409,
  /** No year covers the date, or its month is closed. `date`. */
  'accounting.period_closed': 409,
  /** `date`. */
  'accounting.period_missing': 409,
  /** A posted entry never changes: reverse it. */
  'accounting.entry_posted': 409,
  /** Only a posted entry can be reversed, and only once. */
  'accounting.not_reversible': 409,
  /** `code`. A heading, an archived account, or one that does not exist. */
  'accounting.account_not_usable': 409,
  /** `code`. Account 40 or 41 without a third party. */
  'accounting.partner_required': 409,
  /** The account carries entries, or a rule or cashbox uses it. */
  'accounting.account_in_use': 409,
  /** No active rule for the operation. `eventKey`. */
  'accounting.rule_missing': 409,
  /** The document's own figures do not add up. `total`, `expected`. */
  'accounting.source_unbalanced': 409,
  /** Drafts or operations not posted yet. `count`. */
  'accounting.period_not_ready': 409,
  /** An earlier period is still open. `date`. */
  'accounting.earlier_period_open': 409,
  /** Locked for ever. */
  'accounting.period_locked': 409,
  /** Lines of two accounts or partners, or a line already matched. */
  'accounting.lettering_mismatch': 409,
  /** The selected lines do not cancel out. `difference`. */
  'accounting.lettering_unbalanced': 409,
} as const satisfies Record<string, number>;
