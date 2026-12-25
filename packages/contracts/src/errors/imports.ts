export const importsErrors = {
  /** The state of the file does not allow it, for example new goods after the reception. */
  'imports.file_locked': 409,
  /** A posted charge has to be cancelled before the file can be cancelled. */
  'imports.has_posted_charges': 409,
  'imports.nothing_to_receive': 409,
  /** `params.lines`: numbers of the lines without the weight or volume that shares a charge. */
  'imports.measure_missing': 409,
  /** `params.missing`: `partner`, `number`, `documentDate`, comma-separated. */
  'imports.reference_missing': 409,
  /** `params`: tvaCode, expected. */
  'imports.tva_mismatch': 409,
  /** `params.count`: charges that are still estimates. */
  'imports.estimates_left': 409,
  /** The landed cost changed and was not carried to stock. */
  'imports.cost_not_carried': 409,
  /** Landed cost and stock already agree. */
  'imports.nothing_to_carry': 409,
  /** Nothing was paid on the invoice yet, or nothing is left. */
  'imports.no_exchange_difference': 409,
} as const satisfies Record<string, number>;
