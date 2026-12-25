import type { platform } from '@zaki/contracts';
import type { z } from 'zod';
import type { Rights, Usage } from './entitlements.js';

/** Companies, people and figures below are invented. */

export type Tenant = Omit<
  platform.Tenant,
  'entitlementsVersion' | 'preset' | 'users' | 'nif' | 'legalForm'
>;
export type Dossier = z.output<typeof platform.dossier>;
export type Subscription = z.output<typeof platform.subscription>;
type AuditEntry = z.output<typeof platform.platformAudit.list.response>['items'][number];

let counter = 1;
export const uuid = () => `01940000-0000-7000-8000-${String(counter++).padStart(12, '0')}`;

const DAY = 86_400_000;
const at = (days: number) => new Date(Date.now() + days * DAY);
export const instant = (days = 0) => at(days).toISOString();
export const day = (days = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Algiers' }).format(at(days));

export interface Record_ {
  tenant: Tenant;
  rights: Rights | null;
  openTours: number;
  subscriptions: Subscription[];
  licenses: z.output<typeof platform.license>[];
  impersonations: z.output<typeof platform.impersonation>[];
}

const usage = (
  users: number,
  warehouses: number,
  vans: number,
  invoices: number,
  dossiers = 1,
): Usage => ({
  max_users: users,
  max_warehouses: warehouses,
  max_cash_vans: vans,
  max_monthly_invoices: invoices,
  max_dossiers: dossiers,
  storage_mb: Math.round(invoices * 0.9),
});

interface Sample {
  name: string;
  nameAr: string;
  form: Dossier['legalForm'];
  slug: string;
  wilaya: string;
  city: string;
  status: Tenant['status'];
  mode?: Tenant['deploymentMode'];
  preset: Rights['preset'] | null;
  overrides?: Partial<Pick<Rights, 'modules' | 'flags' | 'quotas'>>;
  used: Usage;
  tours?: number;
  /** Days until the paid period ends, with its price. */
  period?: [days: number, amountHt: string, cycle: Subscription['billingCycle']];
  contact: string;
}
const on = (reason: string, days: number | null = null) => ({
  state: 'ON' as const,
  expiresAt: days === null ? null : instant(days),
  reason,
});

const SAMPLES: Sample[] = [
  {
    name: 'Tell Négoce',
    nameAr: 'تل للتجارة',
    form: 'SARL',
    slug: 'tell-negoce',
    wilaya: '16',
    city: '14 rue des Frères Oudek, Oued Smar',
    status: 'ACTIVE',
    preset: 'GROSSISTE_PRO',
    used: usage(8, 3, 1, 3120),
    tours: 1,
    period: [6, '18000.0000', 'MONTHLY'],
    contact: 'Karim Benali',
    overrides: {
      modules: { cash_van_dsd: on('Essai camion demandé par le client', 24) },
      quotas: { max_cash_vans: { limit: 2, expiresAt: null } },
    },
  },
  {
    name: 'Djurdjura Distribution',
    nameAr: 'جرجرة للتوزيع',
    form: 'EURL',
    slug: 'djurdjura-distribution',
    wilaya: '15',
    city: 'Zone d’activité, Draâ Ben Khedda',
    status: 'ACTIVE',
    mode: 'HYBRID_LOCAL',
    preset: 'DISTRIBUTEUR_CASHVAN',
    used: usage(19, 4, 7, 11840, 2),
    tours: 3,
    period: [19, '156000.0000', 'SEMI_ANNUAL'],
    contact: 'Nadia Hamdi',
  },
  {
    name: 'Ziban Agro',
    nameAr: 'زيبان أغرو',
    form: 'SPA',
    slug: 'ziban-agro',
    wilaya: '07',
    city: 'Route de Tolga, Biskra',
    status: 'ACTIVE',
    preset: 'ENTERPRISE_SUR_MESURE',
    used: usage(46, 11, 14, 27310, 3),
    period: [141, '720000.0000', 'ANNUAL'],
    contact: 'Yacine Rahmani',
  },
  {
    name: 'Hodna Boissons',
    nameAr: 'الحضنة للمشروبات',
    form: 'SARL',
    slug: 'hodna-boissons',
    wilaya: '28',
    city: 'Cité 500 logements, M’Sila',
    status: 'PAST_DUE',
    preset: 'GROSSISTE_PRO',
    used: usage(9, 2, 0, 4210),
    period: [-9, '18000.0000', 'MONTHLY'],
    contact: 'Sofiane Meziane',
  },
  {
    name: 'Ets Saïd Cosmétiques',
    nameAr: 'مؤسسة سعيد لمواد التجميل',
    form: 'PERSONNE_PHYSIQUE',
    slug: 'said-cosmetiques',
    wilaya: '19',
    city: 'Rue du 8 mai 1945, El Eulma',
    status: 'TRIAL',
    preset: 'GROSSISTE_ESSENTIEL',
    used: usage(2, 1, 0, 87),
    contact: 'Saïd Khelifi',
  },
  {
    name: 'Oranie Détergents',
    nameAr: 'وهران للمنظفات',
    form: 'SARL',
    slug: 'oranie-detergents',
    wilaya: '31',
    city: 'Zone industrielle, Hassi Ameur',
    status: 'ACTIVE',
    preset: 'GROSSISTE_PRO',
    used: usage(10, 5, 0, 4870),
    period: [27, '54000.0000', 'QUARTERLY'],
    contact: 'Amel Bouzid',
  },
  {
    name: 'Seybouse Alimentation',
    nameAr: 'سيبوس للمواد الغذائية',
    form: 'SNC',
    slug: 'seybouse-alimentation',
    wilaya: '23',
    city: 'Rue Asla Hocine, Annaba',
    status: 'SUSPENDED',
    preset: 'GROSSISTE_ESSENTIEL',
    used: usage(3, 1, 0, 0),
    period: [-52, '9000.0000', 'MONTHLY'],
    contact: 'Rachid Toumi',
  },
  {
    name: 'Mitidja Confiserie',
    nameAr: 'متيجة للحلويات',
    form: 'EURL',
    slug: 'mitidja-confiserie',
    wilaya: '09',
    city: 'Boufarik centre',
    status: 'PROSPECT',
    preset: null,
    used: usage(0, 0, 0, 0, 0),
    contact: 'Lilia Mansouri',
  },
  {
    name: 'Aurès Papeterie',
    nameAr: 'الأوراس للوراقة',
    form: 'SARL',
    slug: 'aures-papeterie',
    wilaya: '05',
    city: 'Zone Kechida, Batna',
    status: 'ACTIVE',
    preset: 'GROSSISTE_ESSENTIEL',
    used: usage(3, 1, 0, 640),
    period: [88, '24300.0000', 'QUARTERLY'],
    contact: 'Walid Ferhat',
  },
  {
    name: 'Dahra Électroménager',
    nameAr: 'الظهرة للأجهزة المنزلية',
    form: 'SARL',
    slug: 'dahra-electromenager',
    wilaya: '02',
    city: 'Route de Ténès, Chlef',
    status: 'ARCHIVED',
    preset: 'GROSSISTE_ESSENTIEL',
    used: usage(3, 1, 0, 0),
    contact: 'Mourad Slimani',
  },
];

const PLAN: Record<Rights['preset'], string> = {
  GROSSISTE_ESSENTIEL: 'ESSENTIEL',
  GROSSISTE_PRO: 'PRO',
  DISTRIBUTEUR_CASHVAN: 'CASHVAN',
  ENTERPRISE_SUR_MESURE: 'SUR_MESURE',
};
const MONTHS = { MONTHLY: 1, QUARTERLY: 3, SEMI_ANNUAL: 6, ANNUAL: 12 } as const;

export function subscriptionOf(
  tenantId: string,
  planCode: string,
  [days, amountHt, cycle]: NonNullable<Sample['period']>,
): Subscription {
  const length = MONTHS[cycle] * 30;
  return {
    id: uuid(),
    tenantId,
    planCode,
    status: days < 0 ? 'PAST_DUE' : 'ACTIVE',
    billingCycle: cycle,
    amountHt,
    startedOn: day(days - length * 3),
    currentPeriodStart: day(days - length + 1),
    currentPeriodEnd: day(days),
    nextPeriod: { start: day(days + 1), end: day(days + length) },
    renewsOn: day(days),
    graceDays: 14,
    renewal: {
      daysLeft: days,
      state:
        days < -14 ? 'GRACE_EXPIRED' : days < 0 ? 'IN_GRACE' : days <= 30 ? 'DUE_SOON' : 'CURRENT',
    },
    payments: [
      ...(days >= 0 && days < 10
        ? [
            {
              id: uuid(),
              method: 'BANK_TRANSFER' as const,
              status: 'PENDING' as const,
              amount: amountHt,
              paidOn: day(-1),
              periodStart: day(days + 1),
              periodEnd: day(days + length),
              reference: 'VIR 2026-11874',
              note: null,
              recordedBy: 'Samira Lounis',
              confirmedAt: null,
            },
          ]
        : []),
      {
        id: uuid(),
        method: 'CHECK',
        status: 'CONFIRMED',
        amount: amountHt,
        paidOn: day(days - length - 2),
        periodStart: day(days - length + 1),
        periodEnd: day(days),
        reference: '0048213',
        note: null,
        recordedBy: 'Samira Lounis',
        confirmedAt: instant(days - length),
      },
      {
        id: uuid(),
        method: 'CASH',
        status: 'CONFIRMED',
        amount: amountHt,
        paidOn: day(days - 2 * length),
        periodStart: day(days - 2 * length + 1),
        periodEnd: day(days - length),
        reference: null,
        note: null,
        recordedBy: 'Samira Lounis',
        confirmedAt: instant(days - 2 * length),
      },
    ],
    version: 1,
  };
}

function build(sample: Sample, index: number): Record_ {
  const id = uuid();
  const digits = String(index + 1).padStart(2, '0');
  const prospect = sample.status === 'PROSPECT';
  const dossier: Dossier = {
    id: uuid(),
    code: 'SIEGE',
    legalName: `${sample.form === 'PERSONNE_PHYSIQUE' ? '' : `${sample.form} `}${sample.name}`,
    legalNameAr: sample.nameAr,
    legalForm: sample.form,
    taxRegime: 'REEL',
    rc: `${sample.wilaya}/00-09${digits}418B${digits}`,
    nif: index === 4 ? '19845030078' : `0${digits}8${sample.wilaya}09${digits}41873`,
    nis: `0${digits}7${sample.wilaya}010${digits}2654`,
    ai: `${sample.wilaya}01 45${digits} 217`,
    activityLabel: 'Commerce de gros',
    shareCapital: null,
    address: sample.city,
    addressAr: null,
    wilayaCode: sample.wilaya,
    phone: null,
    email: null,
    taxOffice: null,
    isDefault: true,
    archivedAt: null,
    warnings: index === 4 ? [{ field: 'nif', code: 'unusual_format' }] : [],
    version: 1,
  };
  const local = sample.mode === 'HYBRID_LOCAL';
  const fingerprint = '7c1e9a40b8d25f36e0a4c97d1b63f852aa40e19c5d7782bb6f03e1d94c5a8b21';
  return {
    tenant: {
      id,
      slug: sample.slug,
      displayName: sample.name,
      status: sample.status,
      deploymentMode: sample.mode ?? 'CLOUD',
      wilayaCode: sample.wilaya,
      renewsOn: sample.period ? day(sample.period[0]) : null,
      createdAt: instant(-30 * (index + 2)),
      contactName: sample.contact,
      contactPhone: `0550 ${digits} 41 87`,
      contactEmail: `contact@${sample.slug}.example`,
      defaultLocale: 'fr',
      trialEndsAt: sample.status === 'TRIAL' ? instant(11) : null,
      suspensionReason: sample.status === 'SUSPENDED' ? 'Deux échéances impayées' : null,
      internalNotes: null,
      dossiers: prospect ? [] : [dossier],
      usage: sample.used,
      nodes: local
        ? [
            {
              id: uuid(),
              kind: 'LOCAL_SERVER',
              status: 'ACTIVE',
              code: 'SRV1',
              name: 'Serveur du dépôt',
              fingerprint,
              lastSeenAt: instant(-0.02),
            },
          ]
        : [],
      actions:
        sample.status === 'ARCHIVED'
          ? []
          : sample.status === 'PROSPECT'
            ? ['OPEN', 'ARCHIVE']
            : sample.status === 'SUSPENDED'
              ? ['REACTIVATE', 'ARCHIVE']
              : ['SUSPEND', 'ARCHIVE'],
      version: 1,
    },
    rights: sample.preset && {
      preset: sample.preset,
      modules: {},
      flags: {},
      quotas: {},
      version: 12 + index * 7,
      ...sample.overrides,
    },
    openTours: sample.tours ?? 0,
    subscriptions:
      sample.period && sample.preset
        ? [subscriptionOf(id, PLAN[sample.preset], sample.period)]
        : [],
    licenses: local
      ? [
          {
            id: uuid(),
            serial: 'ZK-2026-000417',
            nodeFingerprint: fingerprint,
            snapshotVersion: 19,
            issuedAt: instant(-12),
            expiresAt: instant(23),
            graceDays: 14,
            revokedAt: null,
            lifecycle: 'ACTIVE',
          },
          {
            id: uuid(),
            serial: 'ZK-2026-000352',
            nodeFingerprint: fingerprint,
            snapshotVersion: 17,
            issuedAt: instant(-47),
            expiresAt: instant(-12),
            graceDays: 14,
            revokedAt: null,
            lifecycle: 'ACTIVE',
          },
        ]
      : [],
    impersonations:
      index === 0
        ? [
            {
              id: uuid(),
              tenantId: id,
              agent: 'Mehdi Cherif',
              reason: 'Ticket 2214 : écart de timbre sur la clôture du 12',
              startedAt: instant(-8),
              expiresAt: instant(-5.98),
              endedAt: instant(-5.985),
            },
          ]
        : [],
  };
}
export const records = SAMPLES.map(build);

const price = (cycle: Subscription['billingCycle'], amountHt: string) => ({
  billingCycle: cycle,
  amountHt,
  validFrom: '2026-01-01',
  validTo: null,
});
const plan = (
  preset: Rights['preset'],
  nameFr: string,
  nameAr: string,
  [m, q, a]: [string, string, string],
) => ({
  code: PLAN[preset],
  nameFr,
  nameAr,
  preset,
  isPublic: true,
  isActive: true,
  prices: [price('MONTHLY', m), price('QUARTERLY', q), price('ANNUAL', a)],
});
export const plans: z.output<typeof platform.plan>[] = [
  plan('GROSSISTE_ESSENTIEL', 'Essentiel', 'الأساسية', ['9000.0000', '24300.0000', '90000.0000']),
  plan('GROSSISTE_PRO', 'Pro', 'المحترف', ['18000.0000', '48600.0000', '180000.0000']),
  plan('DISTRIBUTEUR_CASHVAN', 'Cash van', 'البيع المتنقل', [
    '28000.0000',
    '75600.0000',
    '280000.0000',
  ]),
];

const member = (
  fullName: string,
  email: string,
  role: z.output<typeof platform.platformUser>['role'],
  mfaEnabled = true,
) => ({
  id: uuid(),
  email,
  fullName,
  role,
  isActive: true,
  mfaEnabled,
  ipAllowlist: [],
  lastLoginAt: mfaEnabled ? instant(-0.3) : null,
});
export const team: z.output<typeof platform.platformUser>[] = [
  member('Lina Aït Saïd', 'lina@zaki.example', 'OWNER'),
  member('Mehdi Cherif', 'mehdi@zaki.example', 'SUPPORT'),
  member('Samira Lounis', 'samira@zaki.example', 'BILLING'),
  member('Anis Kaci', 'anis@zaki.example', 'ADMIN', false),
];

export const audit: AuditEntry[] = [];
export function log(
  action: string,
  tenant: { id: string; displayName: string } | null,
  extra: Partial<AuditEntry> = {},
) {
  audit.unshift({
    id: uuid(),
    at: instant(),
    actor: 'Lina Aït Saïd',
    tenantId: tenant?.id ?? null,
    tenantName: tenant?.displayName ?? null,
    action,
    entityType: 'tenant',
    entityId: tenant?.id ?? null,
    reason: null,
    before: null,
    after: null,
    ...extra,
  });
}
const [first, , , fourth, , , seventh] = records;
if (first && fourth && seventh) {
  log('super-admin.tenant.suspended', seventh.tenant, {
    at: instant(-37),
    reason: 'Deux échéances impayées',
    before: { status: 'PAST_DUE' },
    after: { status: 'SUSPENDED' },
  });
  log('super-admin.impersonation.started', first.tenant, {
    at: instant(-8),
    actor: 'Mehdi Cherif',
    reason: 'Ticket 2214 : écart de timbre sur la clôture du 12',
  });
  log('super-admin.entitlements.changed', first.tenant, {
    at: instant(-7),
    reason: 'Essai camion demandé par le client',
    after: {
      turnedOn: ['cash_van_dsd'],
      turnedOff: [],
      quotasChanged: [{ quota: 'max_cash_vans', before: 0, after: 2 }],
    },
  });
  log('super-admin.payment.recorded', first.tenant, {
    at: instant(-1),
    actor: 'Samira Lounis',
    after: { amount: '18000.0000', method: 'BANK_TRANSFER' },
  });
}
