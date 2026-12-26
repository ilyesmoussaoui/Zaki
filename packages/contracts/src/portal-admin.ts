import { z } from 'zod';
import { endpoint } from './endpoint.js';
import { PHONE } from './portal.js';
import {
  decimalString,
  idParams,
  instant,
  pageOf,
  pageQuery,
  positiveDecimalString,
  uuid,
  version,
} from './primitives.js';

/** The wholesaler's side of the order portal. The clients' side is portal.ts. */

const gate = { module: 'b2b_order_portal' } as const;
const readOrders = { audience: 'tenant', permission: 'sales.document.read', gate } as const;
const manageAccess = { audience: 'tenant', permission: 'portal.access.manage', gate } as const;
const manageSettings = { audience: 'tenant', permission: 'portal.settings.manage', gate } as const;

const person = {
  fullName: z.string().trim().min(2).max(160),
  /** International: `+213550123456`. A phone, an e-mail address, or both. */
  phone: z.string().regex(PHONE, 'phone').nullable(),
  email: z.email().max(254).toLowerCase().nullable(),
  seesAccount: z.boolean(),
};

/** One person of a client who may order. */
export const portalPerson = z.object({
  id: uuid,
  clientId: uuid,
  clientCode: z.string(),
  clientName: z.string(),
  clientNameAr: z.string().nullable(),
  fullName: z.string(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  seesAccount: z.boolean(),
  /** `INVITED`: no password chosen yet. `EXPIRED`: the invitation ran out before that. */
  state: z.enum(['INVITED', 'EXPIRED', 'ACTIVE', 'DISABLED']),
  lastLoginAt: instant.nullable(),
  version,
});
export type PortalPerson = z.infer<typeof portalPerson>;

/** The link is shown once: only its hash is stored. Whoever opens it first chooses the password. */
export const portalInvitation = z.object({
  person: portalPerson,
  link: z.url(),
  expiresAt: instant,
});
export type PortalInvitation = z.infer<typeof portalInvitation>;

export const portalPeople = {
  list: endpoint({
    id: 'portalPeople.list',
    method: 'GET',
    path: '/api/v1/portal/people',
    access: manageAccess,
    query: pageQuery.extend({ clientId: uuid.optional() }),
    response: pageOf(portalPerson),
  }),
  create: endpoint({
    id: 'portalPeople.create',
    method: 'POST',
    path: '/api/v1/portal/people',
    access: manageAccess,
    body: z
      .strictObject({ clientId: uuid, ...person })
      .refine((v) => v.phone !== null || v.email !== null, { path: ['phone'], error: 'required' }),
    response: portalInvitation,
    status: 201,
  }),
  /** Disabling ends every session of the person at once. */
  update: endpoint({
    id: 'portalPeople.update',
    method: 'PATCH',
    path: '/api/v1/portal/people/:id',
    access: manageAccess,
    params: idParams,
    body: z.strictObject({
      version,
      fullName: person.fullName.optional(),
      phone: person.phone.optional(),
      email: person.email.optional(),
      seesAccount: z.boolean().optional(),
      isActive: z.boolean().optional(),
    }),
    response: portalPerson,
  }),
  /** A new link, for an invitation that ran out or a forgotten password. Earlier links stop. */
  invite: endpoint({
    id: 'portalPeople.invite',
    method: 'POST',
    path: '/api/v1/portal/people/:id/invitation',
    access: manageAccess,
    params: idParams,
    response: portalInvitation,
    status: 201,
  }),
};

/** An order that came in through the portal. It is a BC, and is confirmed or refused as one. */
export const receivedOrder = z.object({
  /** Of the sales document. */
  id: uuid,
  state: z.enum(['WAITING', 'CONFIRMED', 'REFUSED', 'CANCELLED']),
  reference: z.string(),
  clientId: uuid,
  clientName: z.string(),
  clientNameAr: z.string().nullable(),
  sentBy: z.string(),
  /** Of the person who sent it, to answer them. */
  phone: z.string().nullable(),
  sentAt: instant,
  lineCount: z.int(),
  /** As sent. */
  askedTtc: decimalString,
  /** As it is now. */
  totalTtc: decimalString,
  version,
});
export type ReceivedOrder = z.infer<typeof receivedOrder>;

export const receivedOrders = {
  list: endpoint({
    id: 'receivedOrders.list',
    method: 'GET',
    path: '/api/v1/portal/orders',
    access: readOrders,
    /** Waiting orders come oldest first, all of them newest first. */
    query: z.strictObject({
      waiting: z.enum(['true']).optional(),
      cursor: pageQuery.shape.cursor,
      limit: pageQuery.shape.limit,
    }),
    response: pageOf(receivedOrder),
  }),
  count: endpoint({
    id: 'receivedOrders.count',
    method: 'GET',
    path: '/api/v1/portal/orders/waiting',
    access: readOrders,
    response: z.object({ waiting: z.int() }),
  }),
};

export const portalSettings = z.object({
  /** Off: clients still read, and cannot order. */
  acceptsOrders: z.boolean(),
  /** In words: available, low, out. Never a quantity. */
  showsAvailability: z.boolean(),
  minimumOrderHt: decimalString.nullable(),
  welcomeFr: z.string().nullable(),
  welcomeAr: z.string().nullable(),
  /** Families kept off the portal, with everything under them. */
  hiddenFamilyIds: z.array(uuid),
  /** Where clients go. Fixed by the installation. */
  address: z.url(),
  /** 0 until something is saved. */
  version: z.int().nonnegative(),
});
export type PortalSettings = z.infer<typeof portalSettings>;
const welcome = z.string().trim().max(300).nullable();

export const portalAdmin = {
  settings: endpoint({
    id: 'portalAdmin.settings',
    method: 'GET',
    path: '/api/v1/portal/settings',
    access: manageSettings,
    response: portalSettings,
  }),
  saveSettings: endpoint({
    id: 'portalAdmin.settings.save',
    method: 'PUT',
    path: '/api/v1/portal/settings',
    access: manageSettings,
    body: z.strictObject({
      acceptsOrders: z.boolean(),
      showsAvailability: z.boolean(),
      minimumOrderHt: positiveDecimalString.nullable(),
      welcomeFr: welcome,
      welcomeAr: welcome,
      hiddenFamilyIds: z.array(uuid).max(500),
      version: z.int().nonnegative(),
    }),
    response: portalSettings,
  }),
};
