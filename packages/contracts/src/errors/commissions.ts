export const commissionErrors = {
  /** The month is still running. `month`. */
  'commissions.month_not_over': 409,
  /** A later month of this rep is validated, so this one goes there. `month`. */
  'commissions.later_month_validated': 409,
  /** Months of a rep are validated in order. `month`. */
  'commissions.earlier_month_open': 409,
  /** Money moved since the screen was read. `total`. */
  'commissions.total_changed': 409,
  /** An employee is paid on the payslip. */
  'commissions.paid_by_payroll': 409,
} as const satisfies Record<string, number>;
