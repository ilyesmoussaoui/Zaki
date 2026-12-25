import type { platform } from '@zaki/contracts';
import type { z } from 'zod';
import { recordPlatformAudit, type PlatformTx } from '../../../platform/database/index.js';
import { AppError, type PlatformContext } from '../../../platform/kernel/index.js';
import {
  compareRulesets,
  planPublication,
  SAMPLE_RECEIPTS,
  stampDuty,
  validateRuleset,
} from '../domain/ruleset.js';
import type { Deps } from '../ports.js';
import {
  hasOtherAdministrator,
  insertDraft,
  lastEditorId,
  listRulesets,
  lockRulesets,
  markPublished,
  publishedRulesets,
  readApproval,
  readRuleset,
  replaceDraft,
  RULESET_ACTIONS,
  type RulesetView,
  type StoredRuleset,
} from '../repository/rulesets.js';
import { invalidField, unitOfWork } from '../unit-of-work.js';

type Detail = z.input<typeof platform.legalRulesets.get.response>;
type Impact = z.input<typeof platform.rulesetImpact>;
type CreateBody = z.output<typeof platform.legalRulesets.createDraft.body>;
type UpdateBody = z.output<typeof platform.legalRulesets.updateDraft.body>;
type ApproveBody = z.output<typeof platform.legalRulesets.approve.body>;
type PublishBody = z.output<typeof platform.legalRulesets.publish.body>;

/** API processes keep published rulesets in memory. They also reload on a timer. */
export const RULESETS_CHANNEL = 'legal-rulesets';

async function detail(tx: PlatformTx, ctx: PlatformContext, id: string): Promise<Detail> {
  const { view, content, sha256 } = await readRuleset(tx, id);
  const approval = await readApproval(tx, id, sha256);
  const editor = (await lastEditorId(tx, id)) ?? ctx.identity.platformUserId;
  return {
    ...view,
    currentSha256: sha256,
    content: content as Detail['content'],
    issues: validateRuleset(content) as Detail['issues'],
    approval: approval && { ...approval, at: approval.at.toISOString() },
    approvalNeededFrom: (await hasOtherAdministrator(tx, editor))
      ? 'ANOTHER_ADMINISTRATOR'
      : 'SELF',
  };
}

export const listAll = (deps: Deps) => deps.db.withPlatform(listRulesets);
export const getRuleset = (deps: Deps, ctx: PlatformContext, id: string) =>
  deps.db.withPlatform((tx) => detail(tx, ctx, id));

function assertPeriod(header: { effectiveFrom: string; effectiveTo: string | null }) {
  if (header.effectiveTo !== null && header.effectiveTo < header.effectiveFrom)
    throw invalidField('effectiveTo', 'before_start');
}

async function lockDraft(tx: PlatformTx, id: string, sha256?: string): Promise<StoredRuleset> {
  await lockRulesets(tx);
  const stored = await readRuleset(tx, id);
  if (stored.view.status !== 'DRAFT')
    throw new AppError('resource.invalid_state', { params: { state: stored.view.status } });
  if (sha256 !== undefined && stored.sha256 !== sha256)
    throw new AppError('resource.version_conflict');
  return stored;
}

export async function createDraft(deps: Deps, ctx: PlatformContext, body: CreateBody) {
  assertPeriod(body);
  return unitOfWork(deps, async (tx) => {
    await lockRulesets(tx);
    const source = await readRuleset(tx, body.cloneFromId);
    const id = await insertDraft(tx, body, source.content);
    await recordPlatformAudit(tx, ctx, {
      action: RULESET_ACTIONS.created,
      entityType: 'legal_ruleset',
      entityId: id,
      after: { code: body.code, copiedFrom: `${source.view.code} v${source.view.version}` },
    });
    return detail(tx, ctx, id);
  });
}

export async function updateDraft(deps: Deps, ctx: PlatformContext, id: string, body: UpdateBody) {
  assertPeriod(body);
  const { content, expectedSha256, ...header } = body;
  // Errors that the database would refuse are reported with their place in the form.
  const refused = validateRuleset(content).filter((i) =>
    ['duplicate', 'bracket_reversed', 'not_a_settlement'].includes(i.code),
  );
  if (refused.length > 0)
    throw new AppError('request.invalid', {
      fields: refused.map((i) => ({ path: `content.${i.path}`, code: i.code })),
    });
  return unitOfWork(deps, async (tx) => {
    const before = await lockDraft(tx, id, expectedSha256);
    await replaceDraft(tx, id, header, content);
    const after = await readRuleset(tx, id);
    await recordPlatformAudit(tx, ctx, {
      action: RULESET_ACTIONS.updated,
      entityType: 'legal_ruleset',
      entityId: id,
      before: { sha256: before.sha256 },
      after: {
        sha256: after.sha256,
        changes: compareRulesets(before.content, after.content).map((c) => ({ ...c })),
      },
    });
    return detail(tx, ctx, id);
  });
}

export async function discardDraft(deps: Deps, ctx: PlatformContext, id: string) {
  return unitOfWork(deps, async (tx) => {
    const { view } = await lockDraft(tx, id);
    await tx.legalRuleset.delete({ where: { id } });
    await recordPlatformAudit(tx, ctx, {
      action: 'super-admin.ruleset.draft_discarded',
      entityType: 'legal_ruleset',
      entityId: id,
      before: { code: view.code, version: view.version },
    });
    return null;
  });
}

/** The ruleset customers use on the draft's first day, else the last one before it. */
function predecessor(draft: RulesetView, published: readonly RulesetView[]): RulesetView | null {
  return published.filter((p) => p.effectiveFrom <= draft.effectiveFrom).at(-1) ?? null;
}

export async function readImpact(deps: Deps, id: string): Promise<Impact> {
  return deps.db.withPlatform(async (tx) => {
    const draft = await readRuleset(tx, id);
    const published = (await publishedRulesets(tx)).filter((p) => p.id !== id);
    const previous = predecessor(draft.view, published);
    const before = previous && (await readRuleset(tx, previous.id)).content;
    const computable = !validateRuleset(draft.content).some((i) => i.severity === 'ERROR');
    const plan =
      draft.view.status === 'DRAFT'
        ? planPublication(draft.view, published)
        : ({ ok: true, steps: [] } as const);
    const named = (ruleset: string) => {
      const found = published.find((p) => p.id === ruleset);
      if (!found) throw new Error('The plan names a ruleset that is not published');
      return { id: found.id, code: found.code, version: found.version };
    };
    return {
      comparedWith: previous,
      changes: before ? compareRulesets(before, draft.content) : [],
      stampSamples: computable
        ? SAMPLE_RECEIPTS.map((received) => ({
            received,
            before: before && stampDuty(before, received),
            after: stampDuty(draft.content, received),
          }))
        : [],
      replaces: plan.ok
        ? plan.steps.map((step) => ({
            ...named(step.id),
            effect: step.kind,
            newEffectiveTo: step.kind === 'SUPERSEDE' ? null : step.effectiveTo,
          }))
        : [],
      conflictsWith: plan.ok ? null : named(plan.conflictsWith.id),
    };
  });
}

function assertPublishable(stored: StoredRuleset) {
  const errors = validateRuleset(stored.content).filter((i) => i.severity === 'ERROR');
  if (errors.length > 0)
    throw new AppError('fiscal.ruleset_invalid', {
      fields: errors.map((i) => ({ path: i.path, code: i.code })),
    });
}

export async function approveRuleset(
  deps: Deps,
  ctx: PlatformContext,
  id: string,
  body: ApproveBody,
) {
  const me = ctx.identity.platformUserId;
  return unitOfWork(deps, async (tx) => {
    const draft = await lockDraft(tx, id, body.sha256);
    assertPublishable(draft);
    if ((await lastEditorId(tx, id)) === me && (await hasOtherAdministrator(tx, me)))
      throw new AppError('fiscal.ruleset_self_approval');
    await deps.auth.verifyFreshTotp(tx, me, body.totp, ctx.now);
    await recordPlatformAudit(tx, ctx, {
      action: RULESET_ACTIONS.approved,
      entityType: 'legal_ruleset',
      entityId: id,
      reason: body.sourceChecked,
      after: { sha256: draft.sha256 },
    });
    return detail(tx, ctx, id);
  });
}

/**
 * Makes the ruleset law for every customer. Two different people have then looked at it: the
 * approver, and either the editor or the publisher. The only exception is a team of one.
 */
export async function publishRuleset(
  deps: Deps,
  ctx: PlatformContext,
  id: string,
  body: PublishBody,
) {
  const me = ctx.identity.platformUserId;
  return unitOfWork(deps, async (tx, afterCommit) => {
    const draft = await lockDraft(tx, id, body.sha256);
    assertPublishable(draft);
    const approval = await readApproval(tx, id, draft.sha256);
    if (!approval) throw new AppError('fiscal.ruleset_not_approved');
    const editor = await lastEditorId(tx, id);
    const alone = [editor ?? me, me].every((person) => person === approval.byId);
    if (alone && (await hasOtherAdministrator(tx, me)))
      throw new AppError('fiscal.ruleset_self_approval');
    await deps.auth.verifyFreshTotp(tx, me, body.totp, ctx.now);

    const published = await publishedRulesets(tx);
    const plan = planPublication(draft.view, published);
    if (!plan.ok) {
      const { code } = plan.conflictsWith;
      throw new AppError('fiscal.ruleset_overlap', { params: { code } });
    }
    const by = { platformUserId: me, now: ctx.now };
    let supersedesId: string | undefined;
    for (const step of plan.steps) {
      if (step.kind === 'CLOSE') {
        await tx.legalRuleset.update({
          where: { id: step.id },
          data: { effectiveTo: new Date(`${step.effectiveTo}T00:00:00Z`) },
        });
        continue;
      }
      // Out of force first: two published rulesets may not share a day, even for an instant.
      await tx.legalRuleset.update({ where: { id: step.id }, data: { status: 'SUPERSEDED' } });
      if (step.kind === 'SUPERSEDE') {
        supersedesId = step.id;
        continue;
      }
      const old = await readRuleset(tx, step.id);
      const shorter = await insertDraft(
        tx,
        { ...old.view, effectiveTo: step.effectiveTo, supersedesId: step.id },
        old.content,
      );
      await markPublished(tx, shorter, by);
    }
    await markPublished(tx, id, { ...by, supersedesId });
    await recordPlatformAudit(tx, ctx, {
      action: 'super-admin.ruleset.published',
      entityType: 'legal_ruleset',
      entityId: id,
      after: {
        code: draft.view.code,
        version: draft.view.version,
        sha256: draft.sha256,
        approvedBy: approval.byId,
        steps: plan.steps.map((step) => ({ ...step })),
      },
    });
    afterCommit(() => deps.cache.publish(RULESETS_CHANNEL, id));
    return detail(tx, ctx, id);
  });
}
