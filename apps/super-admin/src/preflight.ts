import type { PreflightIssue } from '@zaki/contracts';
import type { T } from './messages.js';
import { preflightKeys } from './messages.js';

/** The sentence for a blocker or warning. A code we do not know yet still names its module. */
export function preflightText(t: T, issue: PreflightIssue): string {
  if (issue.code === 'preflight.not_checked') return t('preflight.not_checked');
  const key = preflightKeys.find((candidate) => candidate === issue.code);
  return key
    ? t(key, { count: issue.count })
    : t('preflight.other', { count: issue.count, module: t(`module.${issue.module}`) });
}
