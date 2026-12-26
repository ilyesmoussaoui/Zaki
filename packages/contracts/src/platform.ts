import { z } from 'zod';
import { password, slug, username } from './auth.js';
import { endpoint, platformRole } from './endpoint.js';
import {
  entitlementSnapshot,
  flagKey,
  lifecycle,
  moduleKey,
  overrideState,
  preflightResult,
  quotaKey,
  quotaLimit,
} from './entitlements.js';
import { fileAnswer, fileBytes, UPLOAD_MAX_BYTES } from './files.js';
import {
  decimalString,
  fiscalDate,
  idParams,
  instant,
  locale,
  noContent,
  pageOf,
  pageQuery,
  positiveDecimalString,
  rateString,
  reason,
  uuid,
  version,
} from './primitives.js';
import { PRESET_CODES } from './registry.js';

const any = { audience: 'platform' } as const;
const admins = { audience: 'platform', roles: ['OWNER', 'ADMIN'] } as const;
const billing = { audience: 'platform', roles: ['OWNER', 'ADMIN', 'BILLING'] } as const;
const support = { audience: 'platform', roles: ['OWNER', 'ADMIN', 'SUPPORT'] } as const;
const ownerOnly = { audience: 'platform', roles: ['OWNER'] } as const;

export const presetCode = z.enum(PRESET_CODES);
const totp = z.string().regex(/^\d{6}$/);
/** Addresses or CIDR blocks. Empty means any address. */
const ipAllowlist = z.array(z.union([z.ipv4(), z.ipv6(), z.cidrv4(), z.cidrv6()])).max(50);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/);

// Session -----------------------------------------------------------------------------

export const platformMe = z.object({
  id: uuid,
  email: z.string(),
  fullName: z.string(),
  role: platformRole,
});
export const platformSession = {
  /**
   * Password first, then the same call with a code. On the first login the answer is an
   * enrolment: scan the URI, then repeat the call with the first code, and with `newPassword`
   * when `passwordChange` is true.
   */
  login: endpoint({
    id: 'platformSession.login',
    method: 'POST',
    path: '/platform/v1/auth/login',
    access: { audience: 'public' },
    body: z.object({
      email: z.email(),
      password: z.string().min(1).max(200),
      totp: totp.optional(),
      newPassword: password.optional(),
    }),
    response: z.discriminatedUnion('step', [
      z.object({ step: z.literal('DONE'), me: platformMe }),
      z.object({ step: z.literal('TOTP_REQUIRED') }),
      z.object({
        step: z.literal('TOTP_ENROLMENT'),
        secret: z.string(),
        otpauthUri: z.string(),
        passwordChange: z.boolean(),
      }),
    ]),
  }),
  logout: endpoint({
    id: 'platformSession.logout',
    method: 'POST',
    path: '/platform/v1/auth/logout',
    access: any,
    response: noContent,
    status: 204,
  }),
  me: endpoint({
    id: 'platformSession.me',
    method: 'GET',
    path: '/platform/v1/me',
    access: any,
    response: platformMe,
  }),
  /** Ends every other session of the administrator. */
  changePassword: endpoint({
    id: 'platformSession.changePassword',
    method: 'POST',
    path: '/platform/v1/me/password',
    access: any,
    body: z.object({ current: z.string().max(200), next: password, totp }),
    response: noContent,
    status: 204,
  }),
};

export const platformUser = platformMe.extend({
  isActive: z.boolean(),
  mfaEnabled: z.boolean(),
  ipAllowlist: z.array(z.string()),
  lastLoginAt: instant.nullable(),
});
export const platformUsers = {
  list: endpoint({
    id: 'platformUsers.list',
    method: 'GET',
    path: '/platform/v1/users',
    access: admins,
    response: z.object({ items: z.array(platformUser) }),
  }),
  create: endpoint({
    id: 'platformUsers.create',
    method: 'POST',
    path: '/platform/v1/users',
    access: ownerOnly,
    body: z.object({
      email: z.email(),
      fullName: z.string().trim().min(2).max(160),
      role: platformRole,
      temporaryPassword: password,
      ipAllowlist: ipAllowlist.default([]),
    }),
    response: platformUser,
    status: 201,
  }),
  update: endpoint({
    id: 'platformUsers.update',
    method: 'PATCH',
    path: '/platform/v1/users/:id',
    access: ownerOnly,
    params: idParams,
    body: z.object({
      role: platformRole.optional(),
      isActive: z.boolean().optional(),
      ipAllowlist: ipAllowlist.optional(),
      /** The next login enrols a new authenticator. */
      resetTotp: z.literal(true).optional(),
      /** Chosen by the owner, and changed at the next login. Also resets the authenticator. */
      temporaryPassword: password.optional(),
    }),
    response: platformUser,
  }),
};

// Tenants -----------------------------------------------------------------------------

export const tenantStatus = z.enum([
  'PROSPECT',
  'TRIAL',
  'ACTIVE',
  'PAST_DUE',
  'SUSPENDED',
  'ARCHIVED',
]);
export const deploymentMode = z.enum(['CLOUD', 'HYBRID_LOCAL']);
export const legalForm = z.enum([
  'PERSONNE_PHYSIQUE',
  'EURL',
  'SARL',
  'SPA',
  'SPAS',
  'SNC',
  'SCS',
  'SCA',
  'COOPERATIVE',
  'EPE',
  'GROUPEMENT',
  'AUTRE',
]);
export const taxRegime = z.enum(['REEL', 'REEL_SIMPLIFIE', 'IFU', 'EXONERE']);
const wilayaCode = z.string().regex(/^\d{2}$/);

/** Identifiers are text. Unusual lengths are a warning in the screen, not an error here. */
export const dossierInput = z.object({
  code: z.string().trim().min(1).max(20),
  legalName: z.string().trim().min(2).max(240),
  legalNameAr: z.string().trim().max(240).nullable().optional(),
  legalForm,
  taxRegime: taxRegime.default('REEL'),
  rc: z.string().trim().min(1).max(30),
  nif: z.string().trim().min(1).max(20),
  nis: z.string().trim().min(1).max(20),
  ai: z.string().trim().min(1).max(20),
  activityLabel: z.string().trim().max(240).nullable().optional(),
  shareCapital: positiveDecimalString.nullable().optional(),
  address: z.string().trim().min(3).max(500),
  addressAr: z.string().trim().max(500).nullable().optional(),
  wilayaCode,
  phone: z.string().trim().max(60).nullable().optional(),
  email: z.email().max(254).nullable().optional(),
  taxOffice: z.string().trim().max(160).nullable().optional(),
});
export const dossier = z.object({
  id: uuid,
  code: z.string(),
  legalName: z.string(),
  legalNameAr: z.string().nullable(),
  legalForm,
  taxRegime,
  rc: z.string(),
  nif: z.string(),
  nis: z.string(),
  ai: z.string(),
  activityLabel: z.string().nullable(),
  shareCapital: decimalString.nullable(),
  address: z.string(),
  addressAr: z.string().nullable(),
  wilayaCode,
  phone: z.string().nullable(),
  email: z.string().nullable(),
  taxOffice: z.string().nullable(),
  isDefault: z.boolean(),
  archivedAt: instant.nullable(),
  /** To check with the customer. They never block: official formats have exceptions. */
  warnings: z.array(
    z.object({
      field: z.enum(['nif', 'nis', 'rc', 'ai']),
      code: z.enum(['unusual_format', 'nif_used_by_other_tenant']),
    }),
  ),
  version,
});

export const tenantSummary = z.object({
  id: uuid,
  slug: z.string(),
  displayName: z.string(),
  status: tenantStatus,
  deploymentMode,
  preset: z.string().nullable(),
  wilayaCode: wilayaCode.nullable(),
  entitlementsVersion: z.int().nullable(),
  /** From the default company; null while a prospect has none. */
  legalForm: legalForm.nullable(),
  nif: z.string().nullable(),
  renewsOn: fiscalDate.nullable(),
  users: z.object({ used: z.int().nonnegative(), limit: quotaLimit }).nullable(),
  createdAt: instant,
});
/** What the operator may do next, so the screen shows no button that would be refused. */
export const tenantAction = z.enum(['OPEN', 'SUSPEND', 'REACTIVATE', 'ARCHIVE']);
export const tenant = tenantSummary.extend({
  contactName: z.string().nullable(),
  contactPhone: z.string().nullable(),
  contactEmail: z.string().nullable(),
  defaultLocale: locale,
  trialEndsAt: instant.nullable(),
  suspensionReason: z.string().nullable(),
  internalNotes: z.string().nullable(),
  dossiers: z.array(dossier),
  usage: z.record(quotaKey, z.int().nonnegative()),
  /** Servers that sign for this customer. A licence is issued to one `LOCAL_SERVER`. */
  nodes: z.array(
    z.object({
      id: uuid,
      kind: z.enum(['CLOUD', 'LOCAL_SERVER', 'VAN_DEVICE']),
      status: z.enum(['PENDING', 'ACTIVE', 'QUARANTINED', 'RETIRED']),
      code: z.string(),
      name: z.string(),
      fingerprint: z.string().nullable(),
      lastSeenAt: instant.nullable(),
    }),
  ),
  actions: z.array(tenantAction),
  version,
});
export type Tenant = z.infer<typeof tenant>;

const contact = z.object({
  displayName: z.string().trim().min(2).max(200),
  contactName: z.string().trim().max(160).nullable().optional(),
  contactPhone: z.string().trim().max(30).nullable().optional(),
  contactEmail: z.email().max(254).nullable().optional(),
  defaultLocale: locale.optional(),
  internalNotes: z.string().max(5000).nullable().optional(),
});
const ownerInput = z.object({
  username,
  fullName: z.string().trim().min(2).max(160),
  email: z.email().max(254).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  locale: locale.optional(),
});
const subscriptionInput = z.object({
  planCode: z.string().max(60),
  billingCycle: z.enum(['MONTHLY', 'QUARTERLY', 'SEMI_ANNUAL', 'ANNUAL']),
  /** The agreed price. Without it, the plan's price on the first day applies. */
  amountHt: positiveDecimalString.optional(),
  startsOn: fiscalDate,
  graceDays: z.int().min(0).max(90).default(14),
});
const trial = z.object({ kind: z.literal('TRIAL'), days: z.int().min(1).max(180) });
const subscribed = z.object({
  kind: z.literal('SUBSCRIPTION'),
  subscription: subscriptionInput,
});
/** The owner's first password. Shown once, valid for 7 days, changed at the first login. */
const openedTenant = z.object({
  tenant,
  owner: z.object({ username: z.string(), temporaryPassword: z.string() }).nullable(),
});
const statusChange = z.object({ reason, version });
const dossierParams = z.strictObject({ id: uuid, dossierId: uuid });
const statusEndpoint = (action: 'suspend' | 'reactivate' | 'archive') =>
  endpoint({
    id: `tenants.${action}`,
    method: 'POST',
    path: `/platform/v1/tenants/:id/${action}`,
    access: admins,
    params: idParams,
    body: statusChange,
    response: tenant,
  });

export const tenants = {
  /** `q` searches name, slug, company name, NIF and RC. Newest first. */
  list: endpoint({
    id: 'tenants.list',
    method: 'GET',
    path: '/platform/v1/tenants',
    access: any,
    query: pageQuery.extend({
      status: tenantStatus.optional(),
      preset: presetCode.optional(),
      deploymentMode: deploymentMode.optional(),
      renewsBefore: fiscalDate.optional(),
    }),
    response: pageOf(tenantSummary),
  }),
  get: endpoint({
    id: 'tenants.get',
    method: 'GET',
    path: '/platform/v1/tenants/:id',
    access: any,
    params: idParams,
    response: tenant,
  }),
  /**
   * Creates the tenant, its first company, cloud node, system roles, owner and snapshot.
   * A prospect may be saved without company and owner; `open` then asks for them.
   */
  create: endpoint({
    id: 'tenants.create',
    method: 'POST',
    path: '/platform/v1/tenants',
    access: admins,
    body: contact.extend({
      slug,
      deploymentMode: deploymentMode.default('CLOUD'),
      preset: presetCode,
      wilayaCode: wilayaCode.nullable().optional(),
      start: z.discriminatedUnion('kind', [
        z.object({ kind: z.literal('PROSPECT') }),
        trial,
        subscribed,
      ]),
      dossier: dossierInput.optional(),
      owner: ownerInput.optional(),
    }),
    response: openedTenant,
    status: 201,
  }),
  /** Turns a prospect into a customer. */
  open: endpoint({
    id: 'tenants.open',
    method: 'POST',
    path: '/platform/v1/tenants/:id/open',
    access: admins,
    params: idParams,
    body: z.object({
      version,
      start: z.discriminatedUnion('kind', [trial, subscribed]),
      dossier: dossierInput.optional(),
      owner: ownerInput.optional(),
    }),
    response: openedTenant,
  }),
  update: endpoint({
    id: 'tenants.update',
    method: 'PATCH',
    path: '/platform/v1/tenants/:id',
    access: admins,
    params: idParams,
    body: contact.partial().extend({ wilayaCode: wilayaCode.nullable().optional(), version }),
    response: tenant,
  }),
  addDossier: endpoint({
    id: 'tenants.addDossier',
    method: 'POST',
    path: '/platform/v1/tenants/:id/dossiers',
    access: admins,
    params: idParams,
    body: dossierInput,
    response: dossier,
    status: 201,
  }),
  /** Documents already validated keep the identity they were printed with. */
  updateDossier: endpoint({
    id: 'tenants.updateDossier',
    method: 'PATCH',
    path: '/platform/v1/tenants/:id/dossiers/:dossierId',
    access: admins,
    params: dossierParams,
    body: dossierInput
      .omit({ code: true, taxRegime: true })
      .partial()
      .extend({ taxRegime: taxRegime.optional(), reason, version }),
    response: dossier,
  }),
  /** Hides a company and frees its place. The default company cannot be archived. */
  archiveDossier: endpoint({
    id: 'tenants.archiveDossier',
    method: 'POST',
    path: '/platform/v1/tenants/:id/dossiers/:dossierId/archive',
    access: admins,
    params: dossierParams,
    body: statusChange,
    response: dossier,
  }),
  suspend: statusEndpoint('suspend'),
  reactivate: statusEndpoint('reactivate'),
  archive: statusEndpoint('archive'),
};

// Entitlements ------------------------------------------------------------------------

/** Where a value came from, shown beside each switch. */
export const layer = z.enum(['DEFAULT', 'PRESET', 'OVERRIDE', 'DEPENDENCY', 'NOT_AVAILABLE']);
/** With `PRESET`, the preset that sets the value: often a parent of the tenant's preset. */
const fromPreset = z.string().nullable();
const override = z.object({
  state: overrideState,
  expiresAt: instant.nullable(),
  reason: z.string().nullable(),
});
const switchView = z.object({
  enabled: z.boolean(),
  layer,
  fromPreset,
  /** With `DEPENDENCY`, the modules that are off and keep this one off. */
  requires: z.array(moduleKey),
  override: override.nullable(),
});
export const entitlementView = z.object({
  /** Null for a prospect, which has no rights yet. */
  snapshot: entitlementSnapshot.nullable(),
  presetCode: presetCode.nullable(),
  modules: z.record(moduleKey, switchView),
  flags: z.record(flagKey, switchView),
  quotas: z.record(
    quotaKey,
    z.object({
      limit: quotaLimit,
      layer,
      fromPreset,
      used: z.int().nonnegative(),
      override: z.object({ limit: quotaLimit, expiresAt: instant.nullable() }).nullable(),
    }),
  ),
});
export type EntitlementView = z.infer<typeof entitlementView>;

/** Keys that are left out keep their current override. */
export const entitlementChange = z.object({
  preset: presetCode.optional(),
  modules: z
    .partialRecord(
      moduleKey,
      z.object({ state: overrideState, expiresAt: instant.nullable().default(null) }),
    )
    .default({}),
  flags: z
    .partialRecord(
      flagKey,
      z.object({ state: overrideState, expiresAt: instant.nullable().default(null) }),
    )
    .default({}),
  /** `INHERIT` removes the override; otherwise the limit applies, null meaning unlimited. */
  quotas: z
    .partialRecord(
      quotaKey,
      z.union([
        z.literal('INHERIT'),
        z.object({ limit: quotaLimit, expiresAt: instant.nullable().default(null) }),
      ]),
    )
    .default({}),
});
export const entitlementPreview = z.object({
  /** Send it back when applying. It changes when anything it was computed from changes. */
  previewToken: z.string(),
  before: entitlementSnapshot,
  after: entitlementSnapshot,
  turnedOn: z.array(z.string()),
  turnedOff: z.array(z.string()),
  /** Modules to switch on as well. They are proposed, never added silently. */
  missingDependencies: z.array(z.object({ module: moduleKey, requires: moduleKey })),
  quotasChanged: z.array(z.object({ quota: quotaKey, before: quotaLimit, after: quotaLimit })),
  /** Nothing is removed, but the next creation is refused. */
  quotasExceeded: z.array(z.object({ quota: quotaKey, used: z.int(), limit: z.int() })),
  preflight: preflightResult,
});
export type EntitlementPreview = z.infer<typeof entitlementPreview>;

const presetValues = {
  modules: z.partialRecord(moduleKey, z.boolean()),
  flags: z.partialRecord(flagKey, z.boolean()),
  quotas: z.partialRecord(quotaKey, quotaLimit),
};
export const preset = z.object({
  code: presetCode,
  nameFr: z.string(),
  nameAr: z.string(),
  parent: presetCode.nullable(),
  /** What this preset sets itself. The rest comes from the parent. */
  own: z.object(presetValues),
  /** The same, with inherited values and the preset each one comes from. */
  resolved: z.object({
    modules: z.record(moduleKey, z.object({ enabled: z.boolean(), fromPreset })),
    flags: z.record(flagKey, z.object({ enabled: z.boolean(), fromPreset })),
    quotas: z.record(quotaKey, z.object({ limit: quotaLimit, fromPreset })),
  }),
  /** Customers on this preset or on one that inherits from it. */
  tenantCount: z.int(),
  version,
});
/** Keys left out are not changed. Null removes the preset's own value: the parent's applies. */
const presetChange = {
  modules: z.partialRecord(moduleKey, z.boolean().nullable()).default({}),
  flags: z.partialRecord(flagKey, z.boolean().nullable()).default({}),
  quotas: z.partialRecord(quotaKey, z.union([z.literal('INHERIT'), quotaLimit])).default({}),
};
export const presetPreview = z.object({
  previewToken: z.string(),
  /** Customers whose rights change. An override on a customer can hide the change. */
  affected: z.array(
    z.object({
      tenantId: uuid,
      displayName: z.string(),
      turnedOn: z.array(z.string()),
      turnedOff: z.array(z.string()),
      quotasChanged: z.array(z.object({ quota: quotaKey, before: quotaLimit, after: quotaLimit })),
      preflight: preflightResult,
    }),
  ),
  unaffectedCount: z.int(),
});

export const entitlements = {
  get: endpoint({
    id: 'entitlements.get',
    method: 'GET',
    path: '/platform/v1/tenants/:id/entitlements',
    access: any,
    params: idParams,
    response: entitlementView,
  }),
  preview: endpoint({
    id: 'entitlements.preview',
    method: 'POST',
    path: '/platform/v1/tenants/:id/entitlements/preview',
    access: admins,
    params: idParams,
    body: entitlementChange,
    response: entitlementPreview,
  }),
  apply: endpoint({
    id: 'entitlements.apply',
    method: 'PUT',
    path: '/platform/v1/tenants/:id/entitlements',
    access: admins,
    params: idParams,
    body: entitlementChange.extend({ previewToken: z.string(), reason }),
    response: entitlementView,
  }),
  listPresets: endpoint({
    id: 'entitlements.listPresets',
    method: 'GET',
    path: '/platform/v1/presets',
    access: any,
    response: z.object({ items: z.array(preset) }),
  }),
  previewPreset: endpoint({
    id: 'entitlements.previewPreset',
    method: 'POST',
    path: '/platform/v1/presets/:code/preview',
    access: ownerOnly,
    params: z.object({ code: presetCode }),
    body: z.object(presetChange),
    response: presetPreview,
  }),
  updatePreset: endpoint({
    id: 'entitlements.updatePreset',
    method: 'PUT',
    path: '/platform/v1/presets/:code',
    access: ownerOnly,
    params: z.object({ code: presetCode }),
    body: z.object({ ...presetChange, previewToken: z.string(), reason }),
    response: preset,
  }),
};

// Licences ----------------------------------------------------------------------------

export const license = z.object({
  id: uuid,
  serial: z.string(),
  nodeFingerprint: z.string(),
  snapshotVersion: z.int(),
  issuedAt: instant,
  expiresAt: instant,
  graceDays: z.int(),
  revokedAt: instant.nullable(),
  lifecycle,
});
export const licenses = {
  list: endpoint({
    id: 'licenses.list',
    method: 'GET',
    path: '/platform/v1/tenants/:id/licenses',
    access: any,
    params: idParams,
    response: z.object({ items: z.array(license) }),
  }),
  issue: endpoint({
    id: 'licenses.issue',
    method: 'POST',
    path: '/platform/v1/tenants/:id/licenses',
    access: admins,
    params: idParams,
    body: z.object({
      nodeId: uuid,
      validDays: z.int().min(1).max(400),
      graceDays: z.int().min(0).max(90).default(14),
    }),
    /** `token` is the content of license.jwt. */
    response: license.extend({ token: z.string() }),
    status: 201,
  }),
  revoke: endpoint({
    id: 'licenses.revoke',
    method: 'POST',
    path: '/platform/v1/licenses/:id/revoke',
    access: admins,
    params: idParams,
    body: z.object({ reason }),
    response: license,
  }),
};

// Subscriptions -----------------------------------------------------------------------

export const billingCycle = subscriptionInput.shape.billingCycle;
export const paymentStatus = z.enum(['PENDING', 'CONFIRMED', 'REJECTED', 'REFUNDED']);
export const subscriptionPayment = z.object({
  id: uuid,
  method: z.enum(['CASH', 'CHECK', 'BANK_TRANSFER', 'CCP', 'CIB', 'EDAHABIA', 'BARIDIMOB']),
  status: paymentStatus,
  amount: decimalString,
  paidOn: fiscalDate,
  periodStart: fiscalDate,
  periodEnd: fiscalDate,
  reference: z.string().nullable(),
  note: z.string().nullable(),
  recordedBy: z.string(),
  confirmedAt: instant.nullable(),
});
const period = z.object({ start: fiscalDate, end: fiscalDate });
export const subscription = z.object({
  id: uuid,
  tenantId: uuid,
  planCode: z.string(),
  status: z.enum(['TRIALING', 'ACTIVE', 'PAST_DUE', 'CANCELLED', 'EXPIRED']),
  billingCycle,
  amountHt: decimalString,
  startedOn: fiscalDate,
  currentPeriodStart: fiscalDate,
  currentPeriodEnd: fiscalDate,
  /** The period a renewal would cover. */
  nextPeriod: period,
  renewsOn: fiscalDate.nullable(),
  graceDays: z.int(),
  /** `GRACE_EXPIRED` asks an administrator to decide. Nobody is suspended automatically. */
  renewal: z.object({
    daysLeft: z.int(),
    state: z.enum(['CURRENT', 'DUE_SOON', 'IN_GRACE', 'GRACE_EXPIRED']),
  }),
  payments: z.array(subscriptionPayment),
  version,
});
export const plan = z.object({
  code: z.string(),
  nameFr: z.string(),
  nameAr: z.string(),
  preset: presetCode,
  isPublic: z.boolean(),
  isActive: z.boolean(),
  /** Every price, newest first. `validTo` is the last day it applies. */
  prices: z.array(
    z.object({
      billingCycle,
      amountHt: decimalString,
      validFrom: fiscalDate,
      validTo: fiscalDate.nullable(),
    }),
  ),
});
const planFields = {
  nameFr: z.string().trim().min(2).max(160),
  nameAr: z.string().trim().min(2).max(160),
  preset: presetCode,
};
const planParams = z.strictObject({ code: z.string().max(60) });
export const subscriptions = {
  listPlans: endpoint({
    id: 'subscriptions.listPlans',
    method: 'GET',
    path: '/platform/v1/plans',
    access: any,
    response: z.object({ items: z.array(plan) }),
  }),
  createPlan: endpoint({
    id: 'subscriptions.createPlan',
    method: 'POST',
    path: '/platform/v1/plans',
    access: admins,
    body: z.object({
      code: z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/),
      ...planFields,
      isPublic: z.boolean().default(true),
    }),
    response: plan,
    status: 201,
  }),
  updatePlan: endpoint({
    id: 'subscriptions.updatePlan',
    method: 'PATCH',
    path: '/platform/v1/plans/:code',
    access: admins,
    params: planParams,
    body: z.object({ ...planFields, isPublic: z.boolean(), isActive: z.boolean() }).partial(),
    response: plan,
  }),
  /** Existing subscriptions keep their agreed price. */
  addPlanPrice: endpoint({
    id: 'subscriptions.addPlanPrice',
    method: 'POST',
    path: '/platform/v1/plans/:code/prices',
    access: admins,
    params: planParams,
    body: z.object({ billingCycle, amountHt: positiveDecimalString, validFrom: fiscalDate }),
    response: plan,
    status: 201,
  }),
  list: endpoint({
    id: 'subscriptions.list',
    method: 'GET',
    path: '/platform/v1/tenants/:id/subscriptions',
    access: any,
    params: idParams,
    response: z.object({ items: z.array(subscription) }),
  }),
  /** Every live subscription that ends soon or has ended, the most urgent first. */
  renewals: endpoint({
    id: 'subscriptions.renewals',
    method: 'GET',
    path: '/platform/v1/renewals',
    access: any,
    query: z.strictObject({ withinDays: z.coerce.number().int().min(0).max(365).default(30) }),
    response: z.object({
      items: z.array(
        subscription.omit({ payments: true }).extend({ displayName: z.string(), tenantStatus }),
      ),
    }),
  }),
  create: endpoint({
    id: 'subscriptions.create',
    method: 'POST',
    path: '/platform/v1/tenants/:id/subscriptions',
    access: billing,
    params: idParams,
    body: subscriptionInput,
    response: subscription,
    status: 201,
  }),
  /** A new plan changes the price only. The preset is changed with the entitlements. */
  update: endpoint({
    id: 'subscriptions.update',
    method: 'PATCH',
    path: '/platform/v1/subscriptions/:id',
    access: billing,
    params: idParams,
    body: z.object({
      planCode: z.string().max(60).optional(),
      amountHt: positiveDecimalString.optional(),
      graceDays: z.int().min(0).max(90).optional(),
      reason,
      version,
    }),
    response: subscription,
  }),
  /** The customer keeps access until the end of the paid period. */
  cancel: endpoint({
    id: 'subscriptions.cancel',
    method: 'POST',
    path: '/platform/v1/subscriptions/:id/cancel',
    access: billing,
    params: idParams,
    body: z.object({ reason, version }),
    response: subscription,
  }),
  recordPayment: endpoint({
    id: 'subscriptions.recordPayment',
    method: 'POST',
    path: '/platform/v1/subscriptions/:id/payments',
    access: billing,
    params: idParams,
    body: z
      .object({
        method: subscriptionPayment.shape.method,
        amount: positiveDecimalString.refine((v) => /[1-9]/.test(v), 'positive'),
        paidOn: fiscalDate,
        /** The running period, or the one after it. The server gives the dates. */
        period: z.enum(['CURRENT', 'NEXT']),
        reference: z.string().trim().min(1).max(120).nullable().optional(),
        note: z.string().trim().max(1000).nullable().optional(),
      })
      .refine((b) => b.method === 'CASH' || !!b.reference, {
        error: 'reference_required',
        path: ['reference'],
      }),
    response: subscription,
    status: 201,
  }),
  /**
   * Money received. `settlesPeriod` says the period is now fully paid: that renews the
   * subscription and ends a past-due status. Leave it false for an instalment.
   */
  confirmPayment: endpoint({
    id: 'subscriptions.confirmPayment',
    method: 'POST',
    path: '/platform/v1/payments/:id/confirm',
    access: billing,
    params: idParams,
    body: z.object({ settlesPeriod: z.boolean() }),
    response: subscription,
  }),
  rejectPayment: endpoint({
    id: 'subscriptions.rejectPayment',
    method: 'POST',
    path: '/platform/v1/payments/:id/reject',
    access: billing,
    params: idParams,
    body: z.object({ reason }),
    response: subscription,
  }),
  /** Does not shorten the period already granted. */
  refundPayment: endpoint({
    id: 'subscriptions.refundPayment',
    method: 'POST',
    path: '/platform/v1/payments/:id/refund',
    access: billing,
    params: idParams,
    body: z.object({ reason }),
    response: subscription,
  }),
};

// Legal rulesets ----------------------------------------------------------------------

export const legalRuleset = z.object({
  id: uuid,
  code: z.string(),
  version: z.int(),
  titleFr: z.string(),
  titleAr: z.string(),
  legalReference: z.string(),
  effectiveFrom: fiscalDate,
  effectiveTo: fiscalDate.nullable(),
  status: z.enum(['DRAFT', 'PUBLISHED', 'SUPERSEDED']),
  contentSha256: z.string().nullable(),
  publishedAt: instant.nullable(),
});
export const rulesetContent = z.object({
  tvaRates: z.array(
    z.object({
      code: z.string().max(20),
      rate: rateString,
      isExempt: z.boolean(),
      legalMentionFr: z.string().nullable(),
      legalMentionAr: z.string().nullable(),
    }),
  ),
  stampBrackets: z.array(
    z.object({
      lowerExclusive: positiveDecimalString,
      upperInclusive: positiveDecimalString.nullable(),
      dutyPerTranche: positiveDecimalString,
    }),
  ),
  irgBrackets: z.array(
    z.object({
      lowerExclusive: positiveDecimalString,
      upperInclusive: positiveDecimalString.nullable(),
      rate: rateString,
    }),
  ),
  contributionRates: z.array(
    z.object({
      scheme: z.string().max(40),
      payer: z.enum(['EMPLOYEE', 'EMPLOYER']),
      rate: rateString,
      baseCode: z.string().max(40),
    }),
  ),
  parameters: z.array(
    z.object({
      key: z.string().max(80),
      valueNumeric: decimalString.nullable(),
      valueText: z.string().nullable(),
      legalReference: z.string().nullable(),
      confidence: z.enum(['A', 'B', 'C']),
    }),
  ),
  paymentModes: z.array(
    z.object({ mode: z.string(), isStampable: z.boolean(), requiresReference: z.boolean() }),
  ),
  g50Lines: z.array(
    z.object({
      internalKey: z.string().max(60),
      officialCode: z.string().max(30).nullable(),
      labelFr: z.string(),
      labelAr: z.string(),
      position: z.int(),
    }),
  ),
});
export const rulesetIssue = z.object({
  /** An error blocks approval and publication. A warning must be read. */
  severity: z.enum(['ERROR', 'WARNING']),
  /** For example `parameters.stamp_maximum`. */
  path: z.string(),
  code: z.string(),
  params: z.record(z.string(), z.string()).optional(),
});
const rulesetDetail = legalRuleset.extend({
  /** Of the content as shown. Approval and publication must name it. */
  currentSha256: z.string(),
  content: rulesetContent,
  issues: z.array(rulesetIssue),
  /** Null once the draft has changed since the approval. */
  approval: z
    .object({
      by: z.string(),
      byId: uuid,
      at: instant,
      /** The official text the figures were compared with. */
      sourceChecked: z.string(),
    })
    .nullable(),
  /** `SELF` only when no other administrator can approve. */
  approvalNeededFrom: z.enum(['ANOTHER_ADMINISTRATOR', 'SELF']),
});
/** What publishing would do, computed by the same code that publishes. */
export const rulesetImpact = z.object({
  comparedWith: legalRuleset.nullable(),
  changes: z.array(
    z.object({ path: z.string(), before: z.string().nullable(), after: z.string().nullable() }),
  ),
  /** Cash stamp duty on sample receipts. */
  stampSamples: z.array(
    z.object({ received: decimalString, before: decimalString.nullable(), after: decimalString }),
  ),
  /** Published rulesets that end earlier or are replaced. */
  replaces: z.array(
    z.object({
      id: uuid,
      code: z.string(),
      version: z.int(),
      effect: z.enum(['SUPERSEDE', 'CLOSE', 'SHORTEN']),
      newEffectiveTo: fiscalDate.nullable(),
    }),
  ),
  /** A published ruleset that prevents this one. */
  conflictsWith: z.object({ id: uuid, code: z.string(), version: z.int() }).nullable(),
});
const rulesetHeader = legalRuleset.pick({
  titleFr: true,
  titleAr: true,
  legalReference: true,
  effectiveFrom: true,
  effectiveTo: true,
});
export const legalRulesets = {
  list: endpoint({
    id: 'legalRulesets.list',
    method: 'GET',
    path: '/platform/v1/legal-rulesets',
    access: any,
    response: z.object({ items: z.array(legalRuleset) }),
  }),
  get: endpoint({
    id: 'legalRulesets.get',
    method: 'GET',
    path: '/platform/v1/legal-rulesets/:id',
    access: any,
    params: idParams,
    response: rulesetDetail,
  }),
  /** Clones an existing ruleset into a new draft. */
  createDraft: endpoint({
    id: 'legalRulesets.createDraft',
    method: 'POST',
    path: '/platform/v1/legal-rulesets',
    access: admins,
    body: rulesetHeader.extend({ cloneFromId: uuid, code: z.string().trim().min(2).max(60) }),
    response: rulesetDetail,
    status: 201,
  }),
  updateDraft: endpoint({
    id: 'legalRulesets.updateDraft',
    method: 'PUT',
    path: '/platform/v1/legal-rulesets/:id',
    access: admins,
    params: idParams,
    body: rulesetHeader.extend({
      content: rulesetContent,
      /** `currentSha256` of the draft that was edited, so two editors cannot overwrite each other. */
      expectedSha256: sha256,
    }),
    response: rulesetDetail,
  }),
  /** Only a draft. Published content is kept for ever. */
  discardDraft: endpoint({
    id: 'legalRulesets.discardDraft',
    method: 'DELETE',
    path: '/platform/v1/legal-rulesets/:id',
    access: admins,
    params: idParams,
    response: noContent,
    status: 204,
  }),
  impact: endpoint({
    id: 'legalRulesets.impact',
    method: 'GET',
    path: '/platform/v1/legal-rulesets/:id/impact',
    access: any,
    params: idParams,
    response: rulesetImpact,
  }),
  /**
   * By an administrator who did not edit the draft. When there is no other administrator,
   * the only one approves alone. Editing the draft afterwards cancels the approval.
   */
  approve: endpoint({
    id: 'legalRulesets.approve',
    method: 'POST',
    path: '/platform/v1/legal-rulesets/:id/approve',
    access: admins,
    params: idParams,
    body: z.object({
      totp,
      sha256,
      /** For example the number and date of the Journal officiel. */
      sourceChecked: z.string().trim().min(10).max(1000),
    }),
    response: rulesetDetail,
  }),
  /** Applies to every customer at once. */
  publish: endpoint({
    id: 'legalRulesets.publish',
    method: 'POST',
    path: '/platform/v1/legal-rulesets/:id/publish',
    access: admins,
    params: idParams,
    body: z.object({ totp, sha256 }),
    response: rulesetDetail,
  }),
};

// Support access and vendor audit -----------------------------------------------------

export const impersonation = z.object({
  id: uuid,
  tenantId: uuid,
  agent: z.string(),
  reason: z.string(),
  startedAt: instant,
  expiresAt: instant,
  endedAt: instant.nullable(),
});
export const impersonations = {
  list: endpoint({
    id: 'impersonations.list',
    method: 'GET',
    path: '/platform/v1/tenants/:id/impersonations',
    access: any,
    params: idParams,
    response: z.object({ items: z.array(impersonation) }),
  }),
  /** Sets a read-only tenant session cookie, then the browser opens `redirectTo`. */
  start: endpoint({
    id: 'impersonations.start',
    method: 'POST',
    path: '/platform/v1/tenants/:id/impersonations',
    access: support,
    params: idParams,
    body: z.object({ reason: z.string().trim().min(10).max(500) }),
    response: z.object({ id: uuid, expiresAt: instant, redirectTo: z.string() }),
    status: 201,
  }),
  end: endpoint({
    id: 'impersonations.end',
    method: 'POST',
    path: '/platform/v1/impersonations/:id/end',
    access: support,
    params: idParams,
    response: noContent,
    status: 204,
  }),
};

export const platformAudit = {
  list: endpoint({
    id: 'platformAudit.list',
    method: 'GET',
    path: '/platform/v1/audit-log',
    access: admins,
    query: pageQuery.omit({ q: true }).extend({
      tenantId: uuid.optional(),
      /** A whole action, or the start of one such as `super-admin.tenant.`. */
      action: z.string().trim().max(120).optional(),
    }),
    response: pageOf(
      z.object({
        id: uuid,
        at: instant,
        actor: z.string().nullable(),
        tenantId: uuid.nullable(),
        tenantName: z.string().nullable(),
        action: z.string(),
        entityType: z.string(),
        entityId: uuid.nullable(),
        reason: z.string().nullable(),
        before: z.json().nullable(),
        after: z.json().nullable(),
      }),
    ),
  }),
};

/** As the parts of a release name: `1.0.0`, `1.4.2-rc.1`. */
export const appVersion = z
  .string()
  .trim()
  .regex(/^[0-9A-Za-z][0-9A-Za-z.+-]{0,39}$/);

/**
 * The publisher's written integrity commitment (LF 2026, art. 58): a signed PDF, one per customer
 * and version. It is never edited or withdrawn, because the customer shows it to the tax office.
 * The customer reads it with `integrity.commitments`.
 */
export const publisherCommitments = {
  list: endpoint({
    id: 'publisherCommitments.list',
    method: 'GET',
    path: '/platform/v1/tenants/:id/publisher-commitments',
    access: any,
    params: idParams,
    response: z.object({
      /** The release this installation runs, offered as the version of the next one. */
      currentVersion: z.string(),
      /** Newest first. */
      items: z.array(
        z.object({
          id: uuid,
          appVersion: z.string(),
          issuedOn: fiscalDate,
          issuedBy: z.string().nullable(),
          sha256,
        }),
      ),
    }),
  }),
  /** The body is the signed document, as a PDF. */
  issue: endpoint({
    id: 'publisherCommitments.issue',
    method: 'POST',
    path: '/platform/v1/tenants/:id/publisher-commitments',
    access: ownerOnly,
    params: idParams,
    upload: UPLOAD_MAX_BYTES,
    query: z.object({ appVersion, issuedOn: fiscalDate }),
    body: fileBytes,
    response: z.object({ id: uuid, appVersion: z.string(), issuedOn: fiscalDate }),
    status: 201,
  }),
  document: endpoint({
    id: 'publisherCommitments.document',
    method: 'GET',
    path: '/platform/v1/tenants/:id/publisher-commitments/:commitmentId/document',
    access: any,
    params: z.strictObject({ id: uuid, commitmentId: uuid }),
    response: fileAnswer,
    download: true,
  }),
};
