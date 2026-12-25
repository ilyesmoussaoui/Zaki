import { isOpen, type api, type PermissionKey } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import { AppError, type TenantContext } from '../../../platform/kernel/index.js';
import { AttemptLimiter } from '../attempt-limiter.js';
import { pepperPin } from '../crypto/pin-pepper.js';
import { sameFacts, type Facts } from '../domain/facts.js';
import { accessOf } from '../domain/roles.js';
import { THROTTLES } from '../domain/throttle.js';
import type { AuthDeps } from '../ports.js';
import * as repo from '../repository.js';

/** Long enough to press F9, too short to keep for later. */
const VALID_MS = 2 * 60_000;

type Input = z.output<typeof api.session.approve.body>;

/**
 * A supervisor types their PIN on the seller's screen. The result lets this seller do this one
 * thing, once, with the figures the supervisor saw.
 */
export async function approve(
  deps: AuthDeps,
  input: Input,
  ctx: TenantContext,
): Promise<{ token: string; expiresAt: string }> {
  const definition = deps.permissions[input.permission];
  if (
    !definition?.approvable ||
    !isOpen({ module: definition.module }, ctx.entitlements) ||
    !isOpen(definition.gate, ctx.entitlements)
  ) {
    throw new AppError('auth.forbidden');
  }
  const limiter = new AttemptLimiter(deps.cache);
  const approverKey = `${ctx.tenantId}\n${input.username}`;
  const requesterKey = `${ctx.tenantId}\n${ctx.identity.userId}`;
  await limiter.take(THROTTLES.pinRequester, requesterKey, ctx.now);
  await limiter.take(THROTTLES.pin, approverKey, ctx.now);

  const found = await deps.db.withTenant(ctx, (tx) => repo.findUserByName(tx, input.username));
  const approver =
    found && repo.canSignIn(found) && found.id !== ctx.identity.userId ? found : null;
  const correct = await deps.hasher.verify(
    approver?.pinHash ?? null,
    pepperPin(deps.keys.pin, ctx.tenantId, approver?.id ?? '', input.pin),
  );
  // One answer for a wrong name, PIN or right, so the form is no way to learn who may approve.
  if (!approver || !correct || !accessOf(approver.userRoles).can(input.permission, ctx.dossierId)) {
    throw new AppError('auth.approval_invalid');
  }
  await limiter.clear(THROTTLES.pin, approverKey, ctx.now);
  await limiter.clear(THROTTLES.pinRequester, requesterKey, ctx.now);

  const expiresAt = new Date(ctx.now.getTime() + VALID_MS);
  const id = await deps.db.withTenant(ctx, async (tx) => {
    const approval = await tx.supervisorApproval.create({
      data: {
        tenantId: ctx.tenantId,
        scopeDossierId: ctx.dossierId,
        requestedById: ctx.identity.userId,
        approvedById: approver.id,
        permissionKey: input.permission,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        facts: input.facts,
        reason: input.reason ?? null,
        expiresAt,
        createdAt: ctx.now,
      },
    });
    await recordAudit(tx, ctx, {
      action: 'auth.approval.granted',
      entityType: input.subjectType,
      entityId: input.subjectId,
      reason: input.reason ?? null,
      after: {
        approvalId: approval.id,
        permission: input.permission,
        approvedBy: approver.username,
        facts: input.facts,
      },
    });
    return approval.id;
  });
  return { token: id, expiresAt: expiresAt.toISOString() };
}

export interface ApprovableAction {
  readonly permission: PermissionKey;
  readonly subjectType: string;
  readonly subjectId: string;
  /** Recomputed by the caller from the database, never copied from the request. */
  readonly facts: Facts;
}

/**
 * For the other modules. Passes when the user holds the permission, or uses up the approval sent
 * with the request. Returns the supervisor's id to store on the document, or null.
 *
 * Call it inside the business transaction: if that rolls back, the approval is still usable.
 */
export async function requirePermissionOrApproval(
  tx: TenantTx,
  ctx: TenantContext,
  action: ApprovableAction,
): Promise<string | null> {
  if (ctx.can(action.permission)) return null;
  if (ctx.approvalToken === null) {
    throw new AppError('auth.forbidden', { approvable: action.permission });
  }
  const refused = () => new AppError('auth.approval_invalid', { approvable: action.permission });
  if (!/^[0-9a-f-]{36}$/.test(ctx.approvalToken)) throw refused();
  const approval = await tx.supervisorApproval.findFirst({
    where: {
      id: ctx.approvalToken,
      requestedById: ctx.identity.userId,
      scopeDossierId: ctx.dossierId,
      permissionKey: action.permission,
      subjectType: action.subjectType,
      subjectId: action.subjectId,
      consumedAt: null,
      expiresAt: { gt: ctx.now },
    },
  });
  if (!approval || !sameFacts(approval.facts, action.facts)) throw refused();
  // Two requests may have read it. Only one can change it from null.
  const { count } = await tx.supervisorApproval.updateMany({
    where: { id: approval.id, consumedAt: null },
    data: { consumedAt: ctx.now },
  });
  if (count !== 1) throw refused();
  return approval.approvedById;
}
