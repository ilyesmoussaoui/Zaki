export const fiscalErrors = {
  /** A document cannot be dated before the last one in its series. */
  'fiscal.date_regression': 409,
  'fiscal.series_closed': 409,
  'fiscal.period_filed': 409,
} as const satisfies Record<string, number>;
