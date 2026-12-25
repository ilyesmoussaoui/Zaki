import { z } from 'zod';
import { endpoint } from './endpoint.js';
import { entitlementSnapshot } from './entitlements.js';
import { PERMISSION_KEYS } from './permissions.js';
import {
  idParams,
  instant,
  locale,
  noContent,
  pageOf,
  pageQuery,
  uuid,
  version,
} from './primitives.js';

export const permissionKey = z.enum(PERMISSION_KEYS);
export const slug = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/);
export const username = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{2,80}$/);
/**
 * Length only here. The server also refuses common passwords and any that contain the username,
 * with `request.invalid` and a field code `password.<reason>`.
 */
export const password = z.string().min(10).max(200);
/** Six digits. The server also refuses sequences and repeats, such as 123456 or 121212. */
export const pin = z.string().regex(/^\d{6}$/);

export const dossierSummary = z.object({
  id: uuid,
  code: z.string(),
  legalName: z.string(),
  legalNameAr: z.string().nullable(),
  isDefault: z.boolean(),
});

export const me = z.object({
  user: z.object({
    id: uuid,
    username: z.string(),
    fullName: z.string(),
    fullNameAr: z.string().nullable(),
    locale,
    isTenantOwner: z.boolean(),
    mustChangePassword: z.boolean(),
    preferences: z.record(z.string(), z.json()),
  }),
  tenant: z.object({ id: uuid, slug: z.string(), displayName: z.string() }),
  /** Companies the user may open, with their permissions in each. */
  dossiers: z.array(dossierSummary.extend({ permissions: z.array(permissionKey) })),
  /** Set while a support agent views this account. The session is then read-only. */
  impersonation: z.object({ agent: z.string(), reason: z.string(), expiresAt: instant }).nullable(),
});
export type Me = z.infer<typeof me>;

const signedIn = {
  audience: 'tenant',
  allowedUntil: 'ARCHIVED',
  allowPasswordExpired: true,
} as const;

export const session = {
  login: endpoint({
    id: 'session.login',
    method: 'POST',
    path: '/api/v1/auth/login',
    access: { audience: 'public' },
    body: z.object({ tenant: slug, username, password: z.string().min(1).max(200) }),
    response: me,
  }),
  logout: endpoint({
    id: 'session.logout',
    method: 'POST',
    path: '/api/v1/auth/logout',
    access: signedIn,
    response: noContent,
    status: 204,
  }),
  me: endpoint({
    id: 'session.me',
    method: 'GET',
    path: '/api/v1/me',
    access: signedIn,
    response: me,
  }),
  entitlements: endpoint({
    id: 'session.entitlements',
    method: 'GET',
    path: '/api/v1/me/entitlements',
    access: signedIn,
    response: entitlementSnapshot,
  }),
  updatePreferences: endpoint({
    id: 'session.updatePreferences',
    method: 'PATCH',
    path: '/api/v1/me/preferences',
    access: signedIn,
    body: z.object({
      locale: locale.optional(),
      preferences: z.record(z.string().max(80), z.json()).optional(),
    }),
    response: me,
  }),
  changePassword: endpoint({
    id: 'session.changePassword',
    method: 'POST',
    path: '/api/v1/me/password',
    access: signedIn,
    body: z.object({ current: z.string().max(200), next: password }),
    response: noContent,
    status: 204,
  }),
  setPin: endpoint({
    id: 'session.setPin',
    method: 'POST',
    path: '/api/v1/me/pin',
    access: { audience: 'tenant' },
    body: z.object({ password: z.string().max(200), pin }),
    response: noContent,
    status: 204,
  }),
  /**
   * A supervisor enters their PIN on the seller's screen. Send the token in `x-approval`
   * within two minutes. It works once, for this subject and with these exact facts.
   */
  approve: endpoint({
    id: 'session.approve',
    method: 'POST',
    path: '/api/v1/approvals',
    access: { audience: 'tenant' },
    body: z.object({
      username,
      pin,
      permission: permissionKey,
      subjectType: z.string().max(80),
      subjectId: uuid,
      /** The figures shown to the supervisor, for example `{ "exposureAfter": "561200.0000" }`. */
      facts: z.record(z.string().max(60), z.string().max(120)).default({}),
      reason: z.string().trim().max(500).optional(),
    }),
    response: z.object({ token: z.string(), expiresAt: instant }),
  }),
};

export const roleAssignment = z.object({
  roleId: uuid,
  /** Null means every company of the tenant. */
  dossierId: uuid.nullable(),
});
export const user = z.object({
  id: uuid,
  username: z.string(),
  fullName: z.string(),
  fullNameAr: z.string().nullable(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  locale,
  status: z.enum(['INVITED', 'ACTIVE', 'LOCKED', 'DISABLED']),
  isTenantOwner: z.boolean(),
  hasPin: z.boolean(),
  roles: z.array(roleAssignment),
  lastLoginAt: instant.nullable(),
  version,
});
export type User = z.infer<typeof user>;

const userInput = z.object({
  fullName: z.string().trim().min(2).max(160),
  fullNameAr: z.string().trim().max(160).nullable().optional(),
  email: z.email().max(254).nullable().optional(),
  phone: z.string().trim().max(30).nullable().optional(),
  locale: locale.optional(),
  roles: z.array(roleAssignment).min(1).max(50),
});
const manageUsers = { audience: 'tenant', permission: 'auth.user.manage' } as const;

export const users = {
  list: endpoint({
    id: 'users.list',
    method: 'GET',
    path: '/api/v1/users',
    access: { audience: 'tenant', permission: 'auth.user.read' },
    query: pageQuery,
    response: pageOf(user),
  }),
  get: endpoint({
    id: 'users.get',
    method: 'GET',
    path: '/api/v1/users/:id',
    access: { audience: 'tenant', permission: 'auth.user.read' },
    params: idParams,
    response: user,
  }),
  create: endpoint({
    id: 'users.create',
    method: 'POST',
    path: '/api/v1/users',
    access: manageUsers,
    body: userInput.extend({ username, temporaryPassword: password }),
    response: user,
    status: 201,
    idempotent: true,
  }),
  update: endpoint({
    id: 'users.update',
    method: 'PATCH',
    path: '/api/v1/users/:id',
    access: manageUsers,
    params: idParams,
    body: userInput.partial().extend({ version }),
    response: user,
  }),
  /** Ends every session of the user. */
  setStatus: endpoint({
    id: 'users.setStatus',
    method: 'POST',
    path: '/api/v1/users/:id/status',
    access: manageUsers,
    params: idParams,
    body: z.object({ status: z.enum(['ACTIVE', 'DISABLED']), version }),
    response: user,
  }),
  resetPassword: endpoint({
    id: 'users.resetPassword',
    method: 'POST',
    path: '/api/v1/users/:id/password',
    access: manageUsers,
    params: idParams,
    body: z.object({ temporaryPassword: password }),
    response: noContent,
    status: 204,
  }),
};

export const role = z.object({
  id: uuid,
  code: z.string(),
  nameFr: z.string(),
  nameAr: z.string(),
  isSystem: z.boolean(),
  permissions: z.array(permissionKey),
  userCount: z.int(),
  version,
});
export type Role = z.infer<typeof role>;
const roleInput = z.object({
  nameFr: z.string().trim().min(2).max(120),
  nameAr: z.string().trim().min(2).max(120),
  permissions: z.array(permissionKey),
});
const manageRoles = { audience: 'tenant', permission: 'auth.role.manage' } as const;

export const roles = {
  list: endpoint({
    id: 'roles.list',
    method: 'GET',
    path: '/api/v1/roles',
    access: { audience: 'tenant', permission: 'auth.role.read' },
    response: z.object({ items: z.array(role) }),
  }),
  /** Only permissions whose module is on. */
  permissions: endpoint({
    id: 'roles.permissions',
    method: 'GET',
    path: '/api/v1/permissions',
    access: { audience: 'tenant', permission: 'auth.role.read' },
    response: z.object({
      items: z.array(
        z.object({
          key: permissionKey,
          nameFr: z.string(),
          nameAr: z.string(),
          sensitive: z.boolean(),
        }),
      ),
    }),
  }),
  create: endpoint({
    id: 'roles.create',
    method: 'POST',
    path: '/api/v1/roles',
    access: manageRoles,
    body: roleInput.extend({ code: z.string().regex(/^[A-Z][A-Z0-9_]{1,59}$/) }),
    response: role,
    status: 201,
    idempotent: true,
  }),
  update: endpoint({
    id: 'roles.update',
    method: 'PATCH',
    path: '/api/v1/roles/:id',
    access: manageRoles,
    params: idParams,
    body: roleInput.partial().extend({ version }),
    response: role,
  }),
  remove: endpoint({
    id: 'roles.remove',
    method: 'DELETE',
    path: '/api/v1/roles/:id',
    access: manageRoles,
    params: idParams,
    response: noContent,
    status: 204,
  }),
};
