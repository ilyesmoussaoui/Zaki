import { ALERT_RULES, isOpen, type api } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../../platform/database/index.js';
import { AppError, inDossier, type TenantContext } from '../../../../platform/kernel/index.js';
import type { OwnerDeps } from '../ports.js';
import { rulesOf, subscribe, type Rule } from '../repository/alerts.js';

const present = ({
  createdAt: _,
  recipients: __,
  ...rule
}: Rule): z.input<typeof api.alertRule> => ({
  ...rule,
  severity: ALERT_RULES[rule.code].severity,
  channelIds: [...rule.channelIds],
});

/** A support session reads without writing, so it sees no rule before the first alert. */
const open = async (tx: TenantTx, ctx: TenantContext): Promise<Rule[]> =>
  (await rulesOf(tx, inDossier(ctx), ctx.now, !ctx.identity.impersonation)).filter((rule) =>
    isOpen(ALERT_RULES[rule.code].gate, ctx.entitlements),
  );

export const listRules = (deps: OwnerDeps, ctx: TenantContext) =>
  deps.db.withTenant(ctx, async (tx) => ({ items: (await open(tx, ctx)).map(present) }));

export async function updateRule(
  deps: OwnerDeps,
  id: string,
  change: z.output<typeof api.alertRules.update.body>,
  ctx: TenantContext,
): Promise<z.input<typeof api.alertRule>> {
  return deps.db.withTenant(ctx, async (tx) => {
    const before = (await open(tx, ctx)).find((rule) => rule.id === id);
    if (!before) throw new AppError('resource.not_found');
    const { version, isActive, threshold, days, sendAt, channelIds } = change;
    for (const [path, value, has] of [
      ['threshold', threshold, before.threshold],
      ['days', days, before.days],
      ['sendAt', sendAt, before.sendAt],
    ] as const) {
      if (value !== undefined && has === null) {
        throw new AppError('request.invalid', { fields: [{ path, code: 'invalid' }] });
      }
    }
    const { count } = await tx.alertRule.updateMany({
      where: { id, version },
      data: {
        version: { increment: 1 },
        ...(isActive === undefined ? {} : { isActive }),
        ...(threshold === undefined ? {} : { threshold }),
        parameters: {
          ...((days ?? before.days) === null ? {} : { days: days ?? before.days }),
          ...((sendAt ?? before.sendAt) === null ? {} : { sendAt: sendAt ?? before.sendAt }),
        },
      },
    });
    if (count === 0) throw new AppError('resource.version_conflict');
    if (channelIds) {
      const wanted = [...new Set(channelIds)];
      const known = await tx.alertChannel.count({ where: { id: { in: wanted }, isActive: true } });
      if (known !== wanted.length) throw new AppError('resource.not_found');
      await tx.alertRuleChannel.deleteMany({
        where: { ruleId: id, channelId: { notIn: wanted } },
      });
      await subscribe(tx, ctx.tenantId, { ruleIds: [id], channelIds: wanted });
    }
    const after = (await open(tx, ctx)).find((rule) => rule.id === id);
    if (!after) throw new AppError('resource.not_found');
    const facts = (rule: Rule) => ({
      isActive: rule.isActive,
      threshold: rule.threshold,
      days: rule.days,
      sendAt: rule.sendAt,
      channels: rule.channelIds.length,
    });
    await recordAudit(tx, ctx, {
      action: 'owner.alert_rule.updated',
      entityType: 'alert_rule',
      entityId: id,
      before: { code: before.code, ...facts(before) },
      after: { code: after.code, ...facts(after) },
    });
    return present(after);
  });
}
