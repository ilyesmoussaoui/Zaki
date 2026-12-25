import { z } from 'zod';
import { endpoint } from './endpoint.js';
import { gated } from './gating.js';
import { idParams, pageOf, pageQuery, uuid, version } from './primitives.js';

/** People who sell or deliver. A document names one, and a van tour is driven by one. */

const read = { audience: 'tenant', permission: 'sales.rep.read' } as const;
const manage = { audience: 'tenant', permission: 'sales.rep.manage' } as const;

const flagQuery = z.enum(['true', 'false']).transform((v) => v === 'true');

export const salesRep = z.object({
  id: uuid,
  code: z.string(),
  fullName: z.string(),
  /** May be given a van tour. */
  isDriver: z.boolean(),
  /** The account this person signs in with. A driver needs one. */
  user: z.object({ id: uuid, fullName: z.string() }).nullable(),
  /** Their file in payroll. */
  employeeId: gated(uuid.nullable(), { module: 'payroll_hr' }),
  phone: z.string().nullable(),
  idCardNumber: z.string().nullable(),
  archived: z.boolean(),
  version,
});
export type SalesRep = z.infer<typeof salesRep>;

const text = (max: number) => z.string().trim().min(1).max(max);
const fields = {
  code: text(20),
  fullName: text(160),
  isDriver: z.boolean(),
  userId: uuid.nullable(),
  employeeId: gated(uuid.nullable().optional(), { module: 'payroll_hr' }),
  phone: text(40).nullable(),
  idCardNumber: text(40).nullable(),
};

export const salesReps = {
  list: endpoint({
    id: 'salesReps.list',
    method: 'GET',
    path: '/api/v1/sales-reps',
    access: read,
    query: pageQuery.extend({
      drivers: flagQuery.optional(),
      archived: flagQuery.optional(),
    }),
    response: pageOf(salesRep),
  }),
  get: endpoint({
    id: 'salesReps.get',
    method: 'GET',
    path: '/api/v1/sales-reps/:id',
    access: read,
    params: idParams,
    response: salesRep,
  }),
  create: endpoint({
    id: 'salesReps.create',
    method: 'POST',
    path: '/api/v1/sales-reps',
    access: manage,
    body: z.strictObject({
      ...fields,
      isDriver: fields.isDriver.default(false),
      userId: fields.userId.optional(),
      phone: fields.phone.optional(),
      idCardNumber: fields.idCardNumber.optional(),
    }),
    response: salesRep,
    status: 201,
    idempotent: true,
  }),
  /** Archiving hides the person from new documents. What they sold keeps their name. */
  update: endpoint({
    id: 'salesReps.update',
    method: 'PATCH',
    path: '/api/v1/sales-reps/:id',
    access: manage,
    params: idParams,
    body: z.strictObject({
      version,
      code: fields.code.optional(),
      fullName: fields.fullName.optional(),
      isDriver: fields.isDriver.optional(),
      userId: fields.userId.optional(),
      employeeId: fields.employeeId,
      phone: fields.phone.optional(),
      idCardNumber: fields.idCardNumber.optional(),
      archived: z.boolean().optional(),
    }),
    response: salesRep,
  }),
};
