import { algiersDate } from '@zaki/i18n';
import { platform } from '@zaki/contracts';
import { omit } from '@zaki/ui';
import { createMockFetch, MockProblem, route } from '@zaki/ui/testing';
import {
  audit,
  day,
  instant,
  log,
  plans,
  records,
  subscriptionOf,
  team,
  uuid,
  type Dossier,
  type Record_,
  type Subscription,
} from './data.js';
import {
  compare,
  preflight,
  presetsList,
  storedPresets,
  viewOf,
  withChange,
  type Change,
  type StoredPreset,
} from './entitlements.js';
import { impactOf, rulesets, sha, type Detail } from './rulesets.js';
import { commitmentRoutes } from './commitments.js';
import { serverRoutes } from './servers.js';

const find = <Item>(items: readonly Item[], test: (item: Item) => boolean): Item => {
  const found = items.find(test);
  if (!found) throw new MockProblem('resource.not_found');
  return found;
};
const recordOf = (id: string) => find(records, (item) => item.tenant.id === id);
const lifecycleOf = ({ tenant }: Record_) =>
  tenant.status === 'SUSPENDED'
    ? 'READ_ONLY'
    : tenant.status === 'ARCHIVED'
      ? 'ARCHIVED'
      : 'ACTIVE';

const viewFor = (record: Record_, presets?: StoredPreset[]) =>
  record.rights &&
  viewOf(record.rights, record.tenant.usage, record.tenant.id, lifecycleOf(record), presets);

function full(record: Record_): platform.Tenant {
  const { tenant, rights } = record;
  const main = tenant.dossiers.find((item) => item.isDefault);
  return {
    ...tenant,
    preset: rights?.preset ?? null,
    entitlementsVersion: rights?.version ?? null,
    legalForm: main?.legalForm ?? null,
    nif: main?.nif ?? null,
    users: rights && {
      used: tenant.usage.max_users,
      limit: viewFor(record)?.snapshot.quotas.max_users ?? null,
    },
  };
}
/** The list leaves out what only the page of one customer shows. */
const summary = (record: Record_) => platform.tenantSummary.parse(full(record));

function preview(record: Record_, change: Change) {
  const before = viewFor(record);
  if (!record.rights || !before) throw new MockProblem('resource.invalid_state');
  const rights = withChange(record.rights, change, null);
  const after = viewOf(rights, record.tenant.usage, record.tenant.id, before.snapshot.lifecycle);
  const effect = compare(before.snapshot, after.snapshot);
  return {
    previewToken: JSON.stringify([record.rights.version, change]),
    before: before.snapshot,
    after: after.snapshot,
    ...effect,
    missingDependencies: Object.entries(after.modules).flatMap(([module, item]) =>
      item.layer === 'DEPENDENCY'
        ? item.requires.map((requires) => ({
            module: module as keyof typeof after.modules,
            requires,
          }))
        : [],
    ),
    quotasExceeded: effect.quotasChanged.flatMap(({ quota, after: limit }) =>
      limit !== null && record.tenant.usage[quota] > limit
        ? [{ quota, used: record.tenant.usage[quota], limit }]
        : [],
    ),
    preflight: preflight(effect.turnedOff, record.openTours),
  };
}

const presetWith = (
  code: string,
  change: { modules: object; flags: object; quotas: object },
): StoredPreset[] =>
  storedPresets.map((preset) =>
    preset.code === code
      ? {
          ...preset,
          own: {
            modules: { ...preset.own.modules, ...change.modules },
            flags: { ...preset.own.flags, ...change.flags },
            quotas: { ...preset.own.quotas, ...change.quotas },
          },
        }
      : preset,
  );

const subscriptionById = (id: string) =>
  find(
    records.flatMap((record) => record.subscriptions),
    (item) => item.id === id,
  );
function settle(paymentId: string, change: (subscription: Subscription, index: number) => void) {
  const subscription = find(
    records.flatMap((record) => record.subscriptions),
    (item) => item.payments.some((payment) => payment.id === paymentId),
  );
  change(
    subscription,
    subscription.payments.findIndex((payment) => payment.id === paymentId),
  );
  return structuredClone(subscription);
}
const dossierFrom = (
  input: ReturnType<typeof platform.dossierInput.parse>,
  isDefault: boolean,
): Dossier => ({
  id: uuid(),
  isDefault,
  archivedAt: null,
  warnings: [],
  version: 1,
  ...input,
  legalNameAr: input.legalNameAr ?? null,
  activityLabel: input.activityLabel ?? null,
  shareCapital: input.shareCapital ?? null,
  addressAr: input.addressAr ?? null,
  phone: input.phone ?? null,
  email: input.email ?? null,
  taxOffice: input.taxOffice ?? null,
});
const [owner] = team;
if (!owner) throw new Error('The sample team is empty');
const meOf = () => ({
  id: owner.id,
  email: owner.email,
  fullName: owner.fullName,
  role: owner.role,
});

const SIGNED = 'zaki.mock.console';
const draftOf = (id: string): Detail => {
  const draft = find(rulesets, (item) => item.id === id);
  if (draft.status !== 'DRAFT') throw new MockProblem('resource.invalid_state');
  return draft;
};

const { platformSession, platformUsers, tenants, entitlements, licenses, subscriptions } = platform;

export const routes = [
  route(platformSession.me, () => {
    if (!sessionStorage.getItem(SIGNED)) throw new MockProblem('auth.unauthenticated');
    return meOf();
  }),
  route(platformSession.login, ({ body }) => {
    if (body.password === 'incorrect') throw new MockProblem('auth.invalid_credentials');
    if (!body.totp && body.email.startsWith('nouveau')) {
      const secret = 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP';
      return {
        step: 'TOTP_ENROLMENT' as const,
        secret,
        otpauthUri: `otpauth://totp/Zaki:${encodeURIComponent(body.email)}?secret=${secret}&issuer=Zaki`,
        passwordChange: true,
      };
    }
    if (!body.totp) return { step: 'TOTP_REQUIRED' as const };
    sessionStorage.setItem(SIGNED, '1');
    return { step: 'DONE' as const, me: meOf() };
  }),
  route(platformSession.logout, () => {
    sessionStorage.removeItem(SIGNED);
    return null as never;
  }),

  route(platformUsers.list, () => ({ items: team })),
  route(platformUsers.create, ({ body }) => {
    if (team.some((item) => item.email === body.email)) {
      throw new MockProblem('resource.already_exists', {
        fields: [{ path: 'email', code: 'already_exists' }],
      });
    }
    const created = {
      id: uuid(),
      email: body.email,
      fullName: body.fullName,
      role: body.role,
      isActive: true,
      mfaEnabled: false,
      ipAllowlist: [],
      lastLoginAt: null,
    };
    team.push(created);
    return created;
  }),
  route(platformUsers.update, ({ params, body }) => {
    const user = find(team, (item) => item.id === params.id);
    if (body.role) user.role = body.role;
    if (body.isActive !== undefined) user.isActive = body.isActive;
    if (body.resetTotp || body.temporaryPassword) user.mfaEnabled = false;
    return { ...user };
  }),

  route(tenants.list, ({ query }) => {
    const plain = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
    const items = records
      .map(summary)
      .filter(
        (item) =>
          (!query.status || item.status === query.status) &&
          (!query.preset || item.preset === query.preset) &&
          (!query.q || plain(`${item.displayName} ${item.nif ?? ''}`).includes(plain(query.q))),
      );
    return { items, nextCursor: null };
  }),
  route(tenants.get, ({ params }) => full(recordOf(params.id))),
  route(tenants.create, ({ body }) => {
    if (records.some((item) => item.tenant.slug === body.slug)) {
      throw new MockProblem('resource.already_exists', {
        fields: [{ path: 'slug', code: 'already_exists' }],
      });
    }
    const id = uuid();
    const prospect = body.start.kind === 'PROSPECT';
    const record: Record_ = {
      tenant: {
        id,
        slug: body.slug,
        displayName: body.displayName,
        status: prospect ? 'PROSPECT' : body.start.kind === 'TRIAL' ? 'TRIAL' : 'ACTIVE',
        deploymentMode: body.deploymentMode,
        wilayaCode: body.wilayaCode ?? null,
        renewsOn: null,
        createdAt: instant(),
        contactName: null,
        contactPhone: null,
        contactEmail: null,
        defaultLocale: body.defaultLocale ?? 'fr',
        trialEndsAt: body.start.kind === 'TRIAL' ? instant(body.start.days) : null,
        suspensionReason: null,
        internalNotes: null,
        dossiers: body.dossier ? [dossierFrom(body.dossier, true)] : [],
        usage: {
          max_users: 1,
          max_warehouses: 1,
          max_cash_vans: 0,
          max_monthly_invoices: 0,
          max_dossiers: 1,
          storage_mb: 0,
        },
        nodes: [],
        actions: prospect ? ['OPEN', 'ARCHIVE'] : ['SUSPEND', 'ARCHIVE'],
        version: 1,
      },
      rights: prospect
        ? null
        : { preset: body.preset, modules: {}, flags: {}, quotas: {}, version: 1 },
      openTours: 0,
      subscriptions:
        body.start.kind === 'SUBSCRIPTION'
          ? [
              subscriptionOf(id, body.start.subscription.planCode, [
                30,
                body.start.subscription.amountHt ?? '18000.0000',
                body.start.subscription.billingCycle,
              ]),
            ]
          : [],
      licenses: [],
      impersonations: [],
    };
    records.unshift(record);
    log('super-admin.tenant.created', record.tenant);
    return {
      tenant: full(record),
      owner: body.owner
        ? { username: body.owner.username, temporaryPassword: 'Rk7m-Tq2x-Hn8v-Wd4p' }
        : null,
    };
  }),
  route(tenants.update, ({ params, body }) => {
    const record = recordOf(params.id);
    Object.assign(record.tenant, omit(body, 'version'));
    record.tenant.version += 1;
    return full(record);
  }),
  route(tenants.open, ({ params, body }) => {
    const record = recordOf(params.id);
    if (body.dossier) record.tenant.dossiers.push(dossierFrom(body.dossier, true));
    record.rights = {
      preset: 'GROSSISTE_ESSENTIEL',
      modules: {},
      flags: {},
      quotas: {},
      version: 1,
    };
    Object.assign(record.tenant, {
      status: body.start.kind === 'TRIAL' ? 'TRIAL' : 'ACTIVE',
      actions: ['SUSPEND', 'ARCHIVE'],
      version: record.tenant.version + 1,
    });
    log('super-admin.tenant.opened', record.tenant);
    return {
      tenant: full(record),
      owner: body.owner
        ? { username: body.owner.username, temporaryPassword: 'Rk7m-Tq2x-Hn8v-Wd4p' }
        : null,
    };
  }),
  route(tenants.updateDossier, ({ params, body }) => {
    const dossier = find(
      recordOf(params.id).tenant.dossiers,
      (item) => item.id === params.dossierId,
    );
    Object.assign(dossier, omit(body, 'reason', 'version'), { version: dossier.version + 1 });
    return { ...dossier };
  }),
  route(tenants.archiveDossier, ({ params }) => {
    const dossier = find(
      recordOf(params.id).tenant.dossiers,
      (item) => item.id === params.dossierId,
    );
    dossier.archivedAt = instant();
    return { ...dossier };
  }),
  route(tenants.addDossier, ({ params, body }) => {
    const { tenant } = recordOf(params.id);
    const limit = viewFor(recordOf(params.id))?.snapshot.quotas.max_dossiers;
    if (limit != null && tenant.dossiers.length >= limit) throw new MockProblem('quota.exceeded');
    const dossier = dossierFrom(body, tenant.dossiers.length === 0);
    tenant.dossiers.push(dossier);
    return dossier;
  }),
  ...(
    [
      [tenants.suspend, 'SUSPENDED', ['REACTIVATE', 'ARCHIVE'], 'suspended'],
      [tenants.reactivate, 'ACTIVE', ['SUSPEND', 'ARCHIVE'], 'reactivated'],
      [tenants.archive, 'ARCHIVED', [], 'archived'],
    ] as const
  ).map(([endpoint, status, actions, verb]) =>
    route(endpoint, ({ params, body }) => {
      const record = recordOf(params.id);
      log(`super-admin.tenant.${verb}`, record.tenant, {
        reason: body.reason,
        before: { status: record.tenant.status },
        after: { status },
      });
      Object.assign(record.tenant, {
        status,
        actions: [...actions],
        version: record.tenant.version + 1,
        suspensionReason: status === 'SUSPENDED' ? body.reason : null,
      });
      return full(record);
    }),
  ),

  route(entitlements.get, ({ params }) => {
    const view = viewFor(recordOf(params.id));
    if (view) return view;
    const empty = viewOf(
      { preset: 'GROSSISTE_ESSENTIEL', modules: {}, flags: {}, quotas: {}, version: 1 },
      recordOf(params.id).tenant.usage,
      params.id,
      'ACTIVE',
    );
    return { ...empty, snapshot: null, presetCode: null };
  }),
  route(entitlements.preview, ({ params, body }) => preview(recordOf(params.id), body)),
  route(entitlements.apply, ({ params, body: { reason, ...sent } }) => {
    const change = omit(sent, 'previewToken');
    const record = recordOf(params.id);
    const effect = preview(record, change);
    if (effect.preflight.blockers.length) throw new MockProblem('entitlements.preflight_blocked');
    if (effect.missingDependencies.length) throw new MockProblem('entitlements.dependency_missing');
    if (record.rights) {
      record.rights = {
        ...withChange(record.rights, change, reason),
        version: record.rights.version + 1,
      };
    }
    log('super-admin.entitlements.changed', record.tenant, {
      reason,
      after: {
        turnedOn: effect.turnedOn,
        turnedOff: effect.turnedOff,
        quotasChanged: effect.quotasChanged,
      },
    });
    const view = viewFor(record);
    if (!view) throw new MockProblem('resource.invalid_state');
    return view;
  }),
  route(entitlements.listPresets, () => ({ items: presetsList(records) })),
  route(entitlements.previewPreset, ({ params, body }) => {
    const next = presetWith(params.code, body);
    const affected = records.flatMap((record) => {
      const [before, after] = [viewFor(record), viewFor(record, next)];
      if (!before || !after) return [];
      const effect = compare(before.snapshot, after.snapshot);
      if (!effect.turnedOn.length && !effect.turnedOff.length && !effect.quotasChanged.length)
        return [];
      return [
        {
          tenantId: record.tenant.id,
          displayName: record.tenant.displayName,
          ...effect,
          preflight: preflight(effect.turnedOff, record.openTours),
        },
      ];
    });
    return {
      previewToken: JSON.stringify(body),
      affected,
      unaffectedCount: records.length - affected.length,
    };
  }),
  route(entitlements.updatePreset, ({ params, body }) => {
    storedPresets.splice(0, storedPresets.length, ...presetWith(params.code, body));
    log('super-admin.preset.changed', null, { reason: body.reason, entityType: 'preset' });
    return find(presetsList(records), (item) => item.code === params.code);
  }),

  ...serverRoutes(recordOf),
  ...commitmentRoutes(recordOf),
  route(licenses.list, ({ params }) => ({ items: recordOf(params.id).licenses })),
  route(licenses.issue, ({ params, body }) => {
    const record = recordOf(params.id);
    const node = find(record.tenant.nodes, (item) => item.id === body.nodeId);
    const issued = {
      id: uuid(),
      serial: `ZK-2026-000${500 + record.licenses.length}`,
      nodeFingerprint: node.fingerprint ?? '',
      snapshotVersion: record.rights?.version ?? 1,
      issuedAt: instant(),
      expiresAt: instant(body.validDays),
      graceDays: body.graceDays,
      revokedAt: null,
      lifecycle: 'ACTIVE' as const,
    };
    record.licenses.unshift(issued);
    return { ...issued, token: 'sample.sample.sample' };
  }),
  route(licenses.revoke, ({ params }) => {
    const license = find(
      records.flatMap((record) => record.licenses),
      (item) => item.id === params.id,
    );
    license.revokedAt = instant();
    return { ...license };
  }),

  route(subscriptions.listPlans, () => ({ items: plans })),
  route(subscriptions.createPlan, ({ body }) => {
    const created = { ...body, isActive: true, prices: [] };
    plans.push(created);
    return structuredClone(created);
  }),
  route(subscriptions.updatePlan, ({ params, body }) => {
    const plan = find(plans, (item) => item.code === params.code);
    return structuredClone(Object.assign(plan, body));
  }),
  route(subscriptions.addPlanPrice, ({ params, body }) => {
    const plan = find(plans, (item) => item.code === params.code);
    plan.prices.unshift({ ...body, validTo: null });
    return structuredClone(plan);
  }),
  route(subscriptions.update, ({ params, body: { planCode, amountHt, graceDays } }) => {
    const subscription = subscriptionById(params.id);
    Object.assign(subscription, {
      planCode: planCode ?? subscription.planCode,
      amountHt: amountHt ?? subscription.amountHt,
      graceDays: graceDays ?? subscription.graceDays,
    });
    return structuredClone(subscription);
  }),
  route(subscriptions.list, ({ params }) => ({
    items: structuredClone(recordOf(params.id).subscriptions),
  })),
  route(subscriptions.renewals, ({ query }) => ({
    items: records
      .flatMap((record) =>
        record.subscriptions
          .filter((item) => item.renewal.daysLeft <= query.withinDays)
          .map((item) => ({
            ...omit(item, 'payments'),
            displayName: record.tenant.displayName,
            tenantStatus: record.tenant.status,
          })),
      )
      .sort((a, b) => a.renewal.daysLeft - b.renewal.daysLeft),
  })),
  route(subscriptions.create, ({ params, body }) => {
    const record = recordOf(params.id);
    const amount =
      body.amountHt ??
      plans
        .find((item) => item.code === body.planCode)
        ?.prices.find((item) => item.billingCycle === body.billingCycle)?.amountHt;
    if (!amount) throw new MockProblem('billing.price_missing');
    const created = subscriptionOf(params.id, body.planCode, [30, amount, body.billingCycle]);
    created.payments = [];
    record.subscriptions.unshift(created);
    return structuredClone(created);
  }),
  route(subscriptions.cancel, ({ params }) => {
    const subscription = subscriptionById(params.id);
    subscription.status = 'CANCELLED';
    return structuredClone(subscription);
  }),
  route(subscriptions.recordPayment, ({ params, body }) => {
    const subscription = subscriptionById(params.id);
    const next = body.period === 'NEXT';
    subscription.payments.unshift({
      id: uuid(),
      method: body.method,
      status: 'PENDING',
      amount: body.amount,
      paidOn: body.paidOn,
      periodStart: next ? subscription.nextPeriod.start : subscription.currentPeriodStart,
      periodEnd: next ? subscription.nextPeriod.end : subscription.currentPeriodEnd,
      reference: body.reference ?? null,
      note: body.note ?? null,
      recordedBy: owner.fullName,
      confirmedAt: null,
    });
    return structuredClone(subscription);
  }),
  route(subscriptions.confirmPayment, ({ params, body }) =>
    settle(params.id, (subscription, index) => {
      const payment = subscription.payments[index];
      if (!payment) return;
      Object.assign(payment, { status: 'CONFIRMED', confirmedAt: instant() });
      if (!body.settlesPeriod) return;
      const daysLeft = Math.round(
        (Date.parse(payment.periodEnd) - Date.parse(algiersDate(new Date()))) / 86_400_000,
      );
      Object.assign(subscription, {
        currentPeriodStart: payment.periodStart,
        currentPeriodEnd: payment.periodEnd,
        renewsOn: payment.periodEnd,
        nextPeriod: { start: day(daysLeft + 1), end: day(daysLeft + 30) },
        renewal: { daysLeft, state: daysLeft <= 30 ? 'DUE_SOON' : 'CURRENT' },
      });
    }),
  ),
  ...(
    [
      [subscriptions.rejectPayment, 'REJECTED'],
      [subscriptions.refundPayment, 'REFUNDED'],
    ] as const
  ).map(([endpoint, status]) =>
    route(endpoint, ({ params }) =>
      settle(params.id, (subscription, index) => {
        const payment = subscription.payments[index];
        if (payment) payment.status = status;
      }),
    ),
  ),

  route(platformSession.changePassword, () => null as never),
  route(platform.legalRulesets.list, () => ({
    items: rulesets.map((item) => platform.legalRuleset.parse(item)),
  })),
  route(platform.legalRulesets.get, ({ params }) =>
    structuredClone(find(rulesets, (item) => item.id === params.id)),
  ),
  route(platform.legalRulesets.impact, ({ params }) =>
    impactOf(find(rulesets, (item) => item.id === params.id)),
  ),
  route(platform.legalRulesets.createDraft, ({ body: { cloneFromId, ...header } }) => {
    const source = find(rulesets, (item) => item.id === cloneFromId);
    const draft: Detail = {
      ...structuredClone(source),
      ...header,
      id: uuid(),
      version: 1,
      status: 'DRAFT',
      contentSha256: null,
      publishedAt: null,
      currentSha256: sha(),
      approval: null,
    };
    rulesets.unshift(draft);
    return draft;
  }),
  route(platform.legalRulesets.updateDraft, ({ params, body: { expectedSha256, ...changes } }) => {
    const draft = draftOf(params.id);
    if (draft.currentSha256 !== expectedSha256) throw new MockProblem('resource.version_conflict');
    Object.assign(draft, changes, { currentSha256: sha(), approval: null });
    return structuredClone(draft);
  }),
  route(platform.legalRulesets.discardDraft, ({ params }) => {
    rulesets.splice(rulesets.indexOf(draftOf(params.id)), 1);
    return null as never;
  }),
  route(platform.legalRulesets.approve, ({ params, body }) => {
    const draft = draftOf(params.id);
    draft.approval = {
      by: 'Anis Kaci',
      byId: uuid(),
      at: instant(),
      sourceChecked: body.sourceChecked,
    };
    return structuredClone(draft);
  }),
  route(platform.legalRulesets.publish, ({ params }) => {
    const draft = draftOf(params.id);
    if (!draft.approval) throw new MockProblem('fiscal.ruleset_not_approved');
    Object.assign(draft, {
      status: 'PUBLISHED',
      publishedAt: instant(),
      contentSha256: draft.currentSha256,
    });
    return structuredClone(draft);
  }),

  route(platform.impersonations.list, ({ params }) => ({
    items: recordOf(params.id).impersonations,
  })),
  route(platform.impersonations.start, ({ params, body }) => {
    const record = recordOf(params.id);
    const session = {
      id: uuid(),
      tenantId: params.id,
      agent: owner.fullName,
      reason: body.reason,
      startedAt: instant(),
      expiresAt: instant(1 / 48),
      endedAt: null,
    };
    record.impersonations.unshift(session);
    log('super-admin.impersonation.started', record.tenant, { reason: body.reason });
    return { id: session.id, expiresAt: session.expiresAt, redirectTo: '/' };
  }),
  route(platform.impersonations.end, ({ params }) => {
    const session = find(
      records.flatMap((record) => record.impersonations),
      (item) => item.id === params.id,
    );
    session.endedAt = instant();
    return null as never;
  }),
  route(platform.platformAudit.list, ({ query }) => ({
    items: audit.filter((item) => !query.tenantId || item.tenantId === query.tenantId),
    nextCursor: null,
  })),
];

export function install(): void {
  globalThis.fetch = createMockFetch(routes, { delayMs: 120 });
}
