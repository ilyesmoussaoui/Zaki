export const purchasingErrors = {
  'purchasing.supplier_blocked': 409,
  /** `params.missing`: `supplierNumber`, `supplierDate`, comma-separated. */
  'purchasing.supplier_reference_missing': 409,
  'purchasing.duplicate_supplier_number': 409,
  /** `params`: lineNo, remaining (base units). */
  'purchasing.quantity_exceeds_source': 409,
  /** `params`: lineNo, remaining (HT). */
  'purchasing.credit_exceeds_invoice': 409,
  /** The TVA typed is more than one dinar away from ours. `params`: tvaCode, expected. */
  'purchasing.supplier_tva_mismatch': 409,
  /** The charges of an import file are credited in the file, where their cost is taken back too. */
  'purchasing.belongs_to_import': 409,
} as const satisfies Record<string, number>;
