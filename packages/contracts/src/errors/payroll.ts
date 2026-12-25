export const payrollErrors = {
  /** A run of that month is already being prepared. */
  'payroll.run_in_progress': 409,
  /** Problems on the run must be solved first. `count`. */
  'payroll.run_blocked': 409,
  /** The total differs from the one on screen. `net`. */
  'payroll.total_changed': 409,
  /** Nothing changed since the month was validated. */
  'payroll.nothing_to_correct': 409,
  /** Nobody was employed during that month. */
  'payroll.no_employee': 409,
  /** The month has not begun. */
  'payroll.month_not_started': 409,
  /** No validated payroll in that period. */
  'payroll.nothing_to_declare': 409,
  /** Data required by the fund is missing. `count`. */
  'payroll.declaration_blocked': 409,
  /** The same days are already on leave. */
  'payroll.leave_overlap': 409,
  /** Part of the advance was already taken from a payslip. */
  'payroll.advance_started': 409,
  /** No line of the file could be read. */
  'payroll.attendance_file_empty': 409,
} as const satisfies Record<string, number>;
