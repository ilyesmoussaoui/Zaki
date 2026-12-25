import type { ErrorCode, PermissionKey } from '@zaki/contracts';
import type { TenantTx } from '../../../platform/database/index.js';
import { AppError, type TenantContext } from '../../../platform/kernel/index.js';
import { requirePermissionOrApproval } from '../../auth-rbac/index.js';

/** One sale can break a rule on price, on margin and on credit. */
const MAX_APPROVALS = 5;

/**
 * Lets a sale pass that breaks a rule, when the user or a supervisor may decide so. Otherwise
 * refuses with the rule that was broken. The figures are what the supervisor saw: if they have
 * changed since, the approval no longer counts. Returns the supervisor, or null.
 */
export async function allowOrRefuse(
  tx: TenantTx,
  ctx: TenantContext,
  action: {
    readonly permission: PermissionKey;
    readonly documentId: string;
    readonly refusal: ErrorCode;
    readonly facts: Readonly<Record<string, string>>;
  },
): Promise<string | null> {
  const { permission, facts } = action;
  if (ctx.can(permission)) return null;
  const tokens = (ctx.approvalToken ?? '').split(',').map((token) => token.trim());
  for (const approvalToken of tokens.filter(Boolean).slice(0, MAX_APPROVALS)) {
    try {
      return await requirePermissionOrApproval(
        tx,
        { ...ctx, approvalToken },
        { permission, subjectType: 'sales_document', subjectId: action.documentId, facts },
      );
    } catch (error) {
      // This one was given for another rule.
      if (!(error instanceof AppError) || error.code !== 'auth.approval_invalid') throw error;
    }
  }
  throw new AppError(action.refusal, { params: facts, approvable: permission });
}
