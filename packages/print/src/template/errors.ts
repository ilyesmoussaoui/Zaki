/** Codes the ERP translates. `detail` is the offending piece of the template, for the editor. */
export const TEMPLATE_ISSUES = [
  'HTML_MALFORMED',
  'TAG_NOT_ALLOWED',
  'ATTRIBUTE_NOT_ALLOWED',
  'ATTRIBUTE_VALUE_NOT_ALLOWED',
  'PLACEHOLDER_MALFORMED',
  'PLACEHOLDER_NOT_ALLOWED_HERE',
  'FIELD_UNKNOWN',
  'FIELD_IS_A_LIST',
  'FIELD_IS_NOT_A_LIST',
  'SLOT_UNKNOWN',
  'CSS_MALFORMED',
  'CSS_RULE_NOT_ALLOWED',
  'CSS_SELECTOR_NOT_ALLOWED',
  'CSS_PROPERTY_NOT_ALLOWED',
  'CSS_VALUE_NOT_ALLOWED',
  'TEMPLATE_TOO_LARGE',
  'LEGAL_FIELD_MISSING',
] as const;
export type TemplateIssueCode = (typeof TEMPLATE_ISSUES)[number];

export interface TemplateIssue {
  readonly code: TemplateIssueCode;
  readonly detail: string;
  readonly source: 'html' | 'css';
  /** 1-based line in the submitted text, when known. */
  readonly line: number | null;
}

export class TemplateError extends Error {
  override readonly name = 'TemplateError';
  constructor(readonly issues: readonly TemplateIssue[]) {
    super(issues.map((issue) => `${issue.code}: ${issue.detail}`).join('; '));
  }
}
