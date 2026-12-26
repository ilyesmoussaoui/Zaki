export const fiscalErrors = {
  /** A document cannot be dated before the last one in its series. `lastIssueDate`. */
  'fiscal.date_regression': 409,
  'fiscal.series_closed': 409,
  'fiscal.period_filed': 409,
  /** The company has no machine that may issue legal documents. */
  'fiscal.node_missing': 409,
  /** Its legal documents are issued by another server or device. */
  'fiscal.wrong_node': 409,
  /** A device sent a number that does not follow the last one. `expected`, `received`. */
  'fiscal.number_not_next': 409,
  /** `params.checks`: the codes of the blocking checks, comma-separated. */
  'fiscal.checks_blocking': 409,
  /** Entries arrived since the return was marked ready. */
  'fiscal.figures_changed': 409,
  /** The credit follows from the return of the month before. */
  'fiscal.credit_not_editable': 409,
  'fiscal.gap_explanation_required': 409,
  /** The month before is still open, so its credit is not final. `month`. */
  'fiscal.previous_month_open': 409,
  /** The records of a company are there, but not the chain that protects them. */
  'audit.chain_missing': 409,
  'audit.chain_not_active': 409,
  /** This server's clock is behind the last legal record. `lastRecordAt`. */
  'audit.clock_behind': 409,
  /** An imported record does not extend the chain. `reason`. */
  'audit.link_broken': 409,
} as const satisfies Record<string, number>;
