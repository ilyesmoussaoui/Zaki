import { TEMPLATE_ISSUES, type TemplateIssue } from '@zaki/contracts';

export { TEMPLATE_ISSUES, type TemplateIssue };
export type TemplateIssueCode = TemplateIssue['code'];

export class TemplateError extends Error {
  override readonly name = 'TemplateError';
  constructor(readonly issues: readonly TemplateIssue[]) {
    super(issues.map((issue) => `${issue.code}: ${issue.detail}`).join('; '));
  }
}
