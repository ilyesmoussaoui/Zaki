import {
  PERMISSION_KEYS,
  PERMISSIONS,
  SYSTEM_ROLES,
  type EntitlementSnapshot,
} from '@zaki/contracts';
import { omit } from '@zaki/ui';
import { roles, session, users, type Me, type Role, type User } from '../src/api.js';
import { createMockFetch, makeSnapshot, MockProblem, route } from '@zaki/ui/testing';
import { accounting } from './accounting.js';
import { catalog } from './catalog.js';
import { commissions } from './commissions.js';
import { clients } from './clients.js';
import { deposits } from './deposits.js';
import { imports } from './imports.js';
import { owner } from './owner.js';
import { payroll } from './payroll.js';
import { company } from './company.js';
import { customFields } from './custom-fields.js';
import { fiscal } from './fiscal.js';
import { lots } from './lots.js';
import { portal } from './portal.js';
import { printTemplates } from './print-templates.js';
import { prints } from './prints.js';
import { purchasing } from './purchasing.js';
import { reports } from './reports.js';
import { sales } from './sales.js';
import { server } from './server.js';
import { salesReps } from './sales-reps.js';
import { stock } from './stock.js';
import { tours } from './tours.js';
import { treasury } from './treasury.js';
import { found, nothing, uuid, type MockArea } from './kit.js';
import type { MockState } from './state.js';

/** Sample company for design work. Every name is invented. */

const params = new URLSearchParams(globalThis.location?.search);
const keep = (key: string, fallback: string) => {
  const value = params.get(key) ?? sessionStorage.getItem(`zaki.mock.${key}`) ?? fallback;
  sessionStorage.setItem(`zaki.mock.${key}`, value);
  return value;
};

const PRO = makeSnapshot({
  modules: [
    'wholesale_core',
    'multi_warehouse',
    'batch_fefo',
    'packaging_deposits',
    'owner_alerts',
    'cash_van_dsd',
  ],
  flags: [
    'enable_check_portfolio',
    'enable_promo_free_units',
    'block_expired_batches',
    'enable_telegram_owner_alerts',
    'enable_whatsapp_owner_alerts',
    'enable_custom_fields',
    'enable_custom_print_templates',
    'enable_van_direct_invoicing',
  ],
});
export const PLANS: Record<string, EntitlementSnapshot> = {
  essentiel: makeSnapshot({ modules: ['wholesale_core'], flags: ['enable_promo_free_units'] }),
  pro: PRO,
  tout: makeSnapshot({
    modules: [
      'wholesale_core',
      'multi_warehouse',
      'batch_fefo',
      'packaging_deposits',
      'owner_alerts',
      'cash_van_dsd',
      'sales_commissions',
      'import_d10',
      'payroll_hr',
      'scf_accounting',
      'b2b_order_portal',
    ],
    flags: [
      'enable_check_portfolio',
      'enable_promo_free_units',
      'enable_telegram_owner_alerts',
      'enable_whatsapp_owner_alerts',
      'enable_auto_scf_posting',
      'enable_accountant_portal',
      'enable_custom_fields',
      'enable_custom_print_templates',
    ],
  }),
};

/** One line per area, from `mock/<area>.ts`. */
const AREAS: readonly MockArea[] = [
  catalog,
  clients,
  reports,
  customFields,
  printTemplates,
  sales,
  company,
  salesReps,
  prints,
  purchasing,
  imports,
  stock,
  lots,
  deposits,
  treasury,
  fiscal,
  tours,
  accounting,
  server,
  commissions,
  owner,
  portal,
  // After `company`, whose answers come first.
  payroll,
];

export function createState(): MockState {
  const system = Object.entries(SYSTEM_ROLES).map(([code, role]): Role => ({
    id: uuid(),
    code,
    nameFr: role.fr,
    nameAr: role.ar,
    isSystem: true,
    permissions: role.permissions === 'ALL' ? [...PERMISSION_KEYS] : [...role.permissions],
    userCount: 0,
    version: 1,
  }));
  const roleId = (code: string) => system.find((role) => role.code === code)?.id ?? '';
  let hours = 0;
  const person = (
    fullName: string,
    fullNameAr: string,
    username: string,
    code: string,
    extra: Partial<User> = {},
  ): User => ({
    id: uuid(),
    username,
    fullName,
    fullNameAr,
    email: null,
    phone: null,
    locale: 'fr',
    status: 'ACTIVE',
    isTenantOwner: false,
    hasPin: false,
    roles: [{ roleId: roleId(code), dossierId: null }],
    lastLoginAt: new Date(Date.now() - 3_600_000 * (100 + (hours += 7))).toISOString(),
    version: 1,
    ...extra,
  });
  const everyone = [
    person('Karim Benali', 'كريم بن علي', 'karim', 'OWNER', { isTenantOwner: true, hasPin: true }),
    person('Nadia Ouali', 'نادية والي', 'nadia', 'MANAGER', { hasPin: true }),
    person('Samir Haddad', 'سمير حداد', 'samir', 'SALES'),
    person('Yasmine Rezig', 'ياسمين رزيق', 'yasmine', 'CASHIER'),
    person('Bilal Amrani', 'بلال عمراني', 'bilal', 'STOREKEEPER', {
      status: 'INVITED',
      lastLoginAt: null,
    }),
    person('Hocine Daoud', 'حسين داود', 'hocine', 'DRIVER', { status: 'DISABLED' }),
  ];
  for (const role of system) {
    role.userCount = everyone.filter((user) =>
      user.roles.some((item) => item.roleId === role.id),
    ).length;
  }
  const [owner] = everyone;
  if (!owner) throw new Error('No sample user');
  const dossiers: Me['dossiers'] = [
    {
      id: uuid(),
      code: 'SIEGE',
      legalName: 'SARL Tell Négoce',
      legalNameAr: 'ش.ذ.م.م تل للتجارة',
      isDefault: true,
      permissions: [...PERMISSION_KEYS],
    },
    {
      id: uuid(),
      code: 'BLIDA',
      legalName: 'EURL Tell Blida',
      legalNameAr: 'م.ذ.ش.و تل البليدة',
      isDefault: false,
      permissions: ['company.dossier.read', 'accounting.entry.read', 'accounting.portal.read'],
    },
  ];
  return {
    me: {
      user: {
        id: owner.id,
        username: owner.username,
        fullName: owner.fullName,
        fullNameAr: owner.fullNameAr,
        locale: 'fr',
        isTenantOwner: true,
        mustChangePassword: false,
        preferences: {},
      },
      tenant: {
        id: '01940000-0000-7000-8000-000000000001',
        slug: 'tell-negoce',
        displayName: 'Tell Négoce',
      },
      dossiers,
      impersonation: null,
    },
    rights: PRO,
    roles: system,
    users: everyone,
  };
}

export function createRoutes(state: MockState, signIn: () => Me) {
  const me = () => {
    if (!state.me) throw new MockProblem('auth.unauthenticated');
    return state.me;
  };
  const checkPassword = (path: string, value: string) => {
    if (/azerty|1234567890/.test(value)) {
      throw new MockProblem('request.invalid', { fields: [{ path, code: 'password.too_common' }] });
    }
  };
  return [
    route(session.me, me),
    route(session.entitlements, () => {
      me();
      return state.rights;
    }),
    route(session.login, ({ body }) => {
      if (body.password === 'bloque')
        throw new MockProblem('request.rate_limited', { params: { retryAfterSeconds: 540 } });
      if (body.password === 'incorrect') throw new MockProblem('auth.invalid_credentials');
      const signed = signIn();
      state.me = {
        ...signed,
        user: { ...signed.user, mustChangePassword: body.password === 'provisoire' },
      };
      return state.me;
    }),
    route(session.approve, ({ body }) => {
      const supervisor = state.users.find((user) => user.username === body.username);
      if (!supervisor?.hasPin || body.pin === '000000') {
        throw new MockProblem('auth.approval_invalid');
      }
      return { token: uuid(), expiresAt: new Date(Date.now() + 120_000).toISOString() };
    }),
    route(session.logout, () => {
      state.me = null;
      return nothing;
    }),
    route(session.updatePreferences, ({ body }) => {
      const current = me();
      state.me = {
        ...current,
        user: { ...current.user, locale: body.locale ?? current.user.locale },
      };
      return state.me;
    }),
    route(session.changePassword, ({ body }) => {
      checkPassword('next', body.next);
      const current = me();
      state.me = { ...current, user: { ...current.user, mustChangePassword: false } };
      return nothing;
    }),
    route(session.setPin, ({ body }) => {
      if (/^(\d)\1+$|123456/.test(body.pin)) {
        throw new MockProblem('request.invalid', {
          fields: [{ path: 'pin', code: 'pin.too_simple' }],
        });
      }
      return nothing;
    }),

    route(users.list, ({ query }) => ({
      items: state.users.filter((user) =>
        `${user.fullName} ${user.fullNameAr} ${user.username}`
          .toLowerCase()
          .includes((query.q ?? '').toLowerCase()),
      ),
      nextCursor: null,
    })),
    route(users.create, ({ body }) => {
      if (state.users.some((user) => user.username === body.username)) {
        throw new MockProblem('resource.already_exists', {
          fields: [{ path: 'username', code: 'already_exists' }],
        });
      }
      const created: User = {
        id: uuid(),
        username: body.username,
        fullName: body.fullName,
        fullNameAr: body.fullNameAr ?? null,
        email: null,
        phone: body.phone ?? null,
        locale: body.locale ?? 'fr',
        roles: body.roles,
        status: 'INVITED',
        isTenantOwner: false,
        hasPin: false,
        lastLoginAt: null,
        version: 1,
      };
      state.users.push(created);
      return created;
    }),
    route(users.update, ({ params: { id }, body }) => {
      const user = found(state.users.find((item) => item.id === id));
      Object.assign(user, omit(body, 'version'), { version: user.version + 1 });
      return { ...user };
    }),
    route(users.setStatus, ({ params: { id }, body }) => {
      const user = found(state.users.find((item) => item.id === id));
      Object.assign(user, { status: body.status, version: user.version + 1 });
      return { ...user };
    }),
    route(users.resetPassword, () => nothing),

    route(roles.list, () => ({ items: state.roles.map((role) => ({ ...role })) })),
    route(roles.permissions, () => ({
      items: PERMISSION_KEYS.filter((key) => state.rights.modules[PERMISSIONS[key].module]).map(
        (key) => ({
          key,
          nameFr: PERMISSIONS[key].fr,
          nameAr: PERMISSIONS[key].ar,
          sensitive: 'sensitive' in PERMISSIONS[key],
        }),
      ),
    })),
    route(roles.create, ({ body }) => {
      const created: Role = { id: uuid(), ...body, isSystem: false, userCount: 0, version: 1 };
      state.roles.push(created);
      return created;
    }),
    route(roles.update, ({ params: { id }, body }) => {
      const role = found(state.roles.find((item) => item.id === id));
      Object.assign(role, omit(body, 'version'), { version: role.version + 1 });
      return { ...role };
    }),
    route(roles.remove, ({ params: { id } }) => {
      state.roles = state.roles.filter((role) => role.id !== id);
      return nothing;
    }),
    ...AREAS.flatMap((area) => area(state)),
  ];
}

/**
 * `?plan=essentiel|pro|tout` picks what the company bought and
 * `?etat=lecture|support|grace|deconnecte` how the account stands.
 */
export function install(): void {
  const state = createState();
  const profile = state.me;
  if (!profile) return;
  state.rights = PLANS[keep('plan', 'pro')] ?? PRO;
  const situation = keep('etat', 'normal');
  if (situation === 'lecture') state.rights = { ...state.rights, lifecycle: 'READ_ONLY' };
  if (situation === 'grace') {
    state.rights = {
      ...state.rights,
      license: {
        state: 'GRACE',
        expiresAt: null,
        graceEndsAt: new Date(Date.now() + 6 * 86_400_000).toISOString(),
        clockBehind: false,
      },
    };
  }
  const locale = localStorage.getItem('zaki.locale') === 'ar' ? 'ar' : 'fr';
  const signIn = (): Me => ({
    ...profile,
    user: { ...profile.user, locale },
    impersonation:
      situation === 'support'
        ? {
            agent: 'Mehdi Cherif',
            reason: 'Ticket 2214, écart de timbre',
            expiresAt: new Date(Date.now() + 1_800_000).toISOString(),
          }
        : null,
  });
  state.me = situation === 'deconnecte' ? null : signIn();
  // There is no server to stream signals.
  Reflect.deleteProperty(globalThis, 'EventSource');
  globalThis.fetch = createMockFetch(createRoutes(state, signIn), {
    delayMs: 80,
    rights: () => state.rights,
    headers: () => ({ 'x-entitlements-version': state.rights.revision }),
  });
}
