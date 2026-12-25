export const printingErrors = {
  'custom_fields.key_taken': 409,
  /** `params.max`. */
  'custom_fields.too_many': 409,
  /** `params.issues`: how many. `printTemplates.preview` lists them. */
  'printing.template_rejected': 409,
  /** The totals of the document disagree. It is not printed, and support must look at it. */
  'printing.document_inconsistent': 409,
  /** Ask for `html` instead. */
  'printing.renderer_unavailable': 503,
} as const satisfies Record<string, number>;
