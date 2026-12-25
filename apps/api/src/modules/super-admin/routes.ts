import { platform } from '@zaki/contracts';
import { z } from 'zod';
import { decodeCursor, route, type Route } from '../../platform/kernel/index.js';
import { addDays } from './domain/calendar.js';
import type { Deps } from './ports.js';
import { listPlans, listRenewals, listSubscriptions } from './repository/billing.js';
import { listTenants, readTenant } from './repository/tenants.js';
import {
  applyEntitlements,
  previewEntitlements,
  readEntitlements,
} from './use-cases/entitlements.js';
import {
  endImpersonation,
  listImpersonations,
  startImpersonation,
} from './use-cases/impersonation.js';
import { issueCommitment, listCommitments, readCommitment } from './use-cases/commitments.js';
import { listJournal } from './use-cases/journal.js';
import { issueLicense, listLicenses, revokeLicense } from './use-cases/licenses.js';
import { createTenant, openTenant } from './use-cases/open-account.js';
import { addPlanPrice, createPlan, updatePlan } from './use-cases/plans.js';
import { listPresets, previewPreset, updatePreset } from './use-cases/presets.js';
import {
  approveRuleset,
  createDraft,
  discardDraft,
  getRuleset,
  listAll,
  publishRuleset,
  readImpact,
  updateDraft,
} from './use-cases/rulesets.js';
import {
  cancelSubscription,
  closePayment,
  confirmPayment,
  createSubscription,
  recordPayment,
  updateSubscription,
} from './use-cases/subscriptions.js';
import {
  addDossier,
  archiveDossier,
  changeStatus,
  editTenant,
  updateDossier,
} from './use-cases/tenants.js';

export function superAdminRoutes(deps: Deps): Route[] {
  const {
    tenants,
    entitlements,
    licenses,
    subscriptions,
    legalRulesets,
    impersonations,
    publisherCommitments,
  } = platform;
  // Read at the time of the request: building the routes touches nothing.
  const withPlatform: Deps['db']['withPlatform'] = (work) => deps.db.withPlatform(work);
  return [
    route(tenants.list, ({ query: { cursor, ...filter } }) =>
      withPlatform((tx) =>
        listTenants(tx, { ...filter, ...(cursor && { cursor: decodeCursor(z.uuid(), cursor) }) }),
      ),
    ),
    route(tenants.get, ({ params }, ctx) =>
      withPlatform((tx) => readTenant(tx, params.id, ctx.now)),
    ),
    route(tenants.create, ({ body }, ctx) => createTenant(deps, ctx, body)),
    route(tenants.open, ({ params, body }, ctx) => openTenant(deps, ctx, params.id, body)),
    route(tenants.update, ({ params, body }, ctx) => editTenant(deps, ctx, params.id, body)),
    route(tenants.suspend, ({ params, body }, ctx) =>
      changeStatus(deps, ctx, params.id, 'SUSPEND', body),
    ),
    route(tenants.reactivate, ({ params, body }, ctx) =>
      changeStatus(deps, ctx, params.id, 'REACTIVATE', body),
    ),
    route(tenants.archive, ({ params, body }, ctx) =>
      changeStatus(deps, ctx, params.id, 'ARCHIVE', body),
    ),
    route(tenants.addDossier, ({ params, body }, ctx) => addDossier(deps, ctx, params.id, body)),
    route(tenants.updateDossier, ({ params, body }, ctx) => updateDossier(deps, ctx, params, body)),
    route(tenants.archiveDossier, ({ params, body }, ctx) =>
      archiveDossier(deps, ctx, params, body),
    ),

    route(entitlements.get, ({ params }, ctx) => readEntitlements(deps, ctx, params.id)),
    route(entitlements.preview, ({ params, body }, ctx) =>
      previewEntitlements(deps, ctx, params.id, body),
    ),
    route(entitlements.apply, ({ params, body }, ctx) =>
      applyEntitlements(deps, ctx, params.id, body),
    ),
    route(entitlements.listPresets, async () => ({ items: await listPresets(deps) })),
    route(entitlements.previewPreset, ({ params, body }, ctx) =>
      previewPreset(deps, ctx, params.code, body),
    ),
    route(entitlements.updatePreset, ({ params, body }, ctx) =>
      updatePreset(deps, ctx, params.code, body),
    ),

    route(licenses.list, async ({ params }) => ({ items: await listLicenses(deps, params.id) })),
    route(licenses.issue, ({ params, body }, ctx) => issueLicense(deps, ctx, params.id, body)),
    route(licenses.revoke, ({ params, body }, ctx) =>
      revokeLicense(deps, ctx, params.id, body.reason),
    ),

    route(subscriptions.listPlans, async () => ({ items: await withPlatform(listPlans) })),
    route(subscriptions.createPlan, ({ body }, ctx) => createPlan(deps, ctx, body)),
    route(subscriptions.updatePlan, ({ params, body }, ctx) =>
      updatePlan(deps, ctx, params.code, body),
    ),
    route(subscriptions.addPlanPrice, ({ params, body }, ctx) =>
      addPlanPrice(deps, ctx, params.code, body),
    ),
    route(subscriptions.list, async ({ params }, ctx) => ({
      items: await withPlatform((tx) => listSubscriptions(tx, params.id, ctx.fiscalDate)),
    })),
    route(subscriptions.renewals, async ({ query }, ctx) => ({
      items: await withPlatform((tx) =>
        listRenewals(tx, addDays(ctx.fiscalDate, query.withinDays), ctx.fiscalDate),
      ),
    })),
    route(subscriptions.create, ({ params, body }, ctx) =>
      createSubscription(deps, ctx, params.id, body),
    ),
    route(subscriptions.update, ({ params, body }, ctx) =>
      updateSubscription(deps, ctx, params.id, body),
    ),
    route(subscriptions.cancel, ({ params, body }, ctx) =>
      cancelSubscription(deps, ctx, params.id, body),
    ),
    route(subscriptions.recordPayment, ({ params, body }, ctx) =>
      recordPayment(deps, ctx, params.id, body),
    ),
    route(subscriptions.confirmPayment, ({ params, body }, ctx) =>
      confirmPayment(deps, ctx, params.id, body.settlesPeriod),
    ),
    route(subscriptions.rejectPayment, ({ params, body }, ctx) =>
      closePayment(deps, ctx, params.id, 'REJECTED', body.reason),
    ),
    route(subscriptions.refundPayment, ({ params, body }, ctx) =>
      closePayment(deps, ctx, params.id, 'REFUNDED', body.reason),
    ),

    route(legalRulesets.list, async () => ({ items: await listAll(deps) })),
    route(legalRulesets.get, ({ params }, ctx) => getRuleset(deps, ctx, params.id)),
    route(legalRulesets.createDraft, ({ body }, ctx) => createDraft(deps, ctx, body)),
    route(legalRulesets.updateDraft, ({ params, body }, ctx) =>
      updateDraft(deps, ctx, params.id, body),
    ),
    route(legalRulesets.discardDraft, ({ params }, ctx) => discardDraft(deps, ctx, params.id)),
    route(legalRulesets.impact, ({ params }) => readImpact(deps, params.id)),
    route(legalRulesets.approve, ({ params, body }, ctx) =>
      approveRuleset(deps, ctx, params.id, body),
    ),
    route(legalRulesets.publish, ({ params, body }, ctx) =>
      publishRuleset(deps, ctx, params.id, body),
    ),

    route(impersonations.list, async ({ params }) => ({
      items: await listImpersonations(deps, params.id),
    })),
    route(impersonations.start, ({ params, body }, ctx) =>
      startImpersonation(deps, ctx, params.id, body.reason),
    ),
    route(impersonations.end, ({ params }, ctx) => endImpersonation(deps, ctx, params.id)),

    route(platform.platformAudit.list, ({ query }) => listJournal(deps, query)),
    route(publisherCommitments.list, ({ params }) => listCommitments(deps, params.id)),
    route(publisherCommitments.issue, ({ params, query, body }, ctx) =>
      issueCommitment(deps, ctx, params.id, query, body),
    ),
    route(publisherCommitments.document, ({ params }) =>
      readCommitment(deps, params.id, params.commitmentId),
    ),
  ];
}
