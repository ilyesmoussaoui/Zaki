import { z } from 'zod';
import { endpoint } from './endpoint.js';
import {
  decimalString,
  fiscalDate,
  idParams,
  instant,
  positiveDecimalString,
  uuid,
  version,
} from './primitives.js';
import { paymentMethod } from './treasury.js';

/**
 * What reps and drivers earn on money really collected. Nothing is stored when a client pays:
 * a month is worked out when somebody opens it, and written when it is validated.
 */

const gate = { module: 'sales_commissions' } as const;
const read = { audience: 'tenant', permission: 'commissions.statement.read', gate } as const;
const validate = {
  audience: 'tenant',
  permission: 'commissions.statement.validate',
  gate,
} as const;
const readPlans = { audience: 'tenant', permission: 'commissions.plan.read', gate } as const;
const managePlans = { audience: 'tenant', permission: 'commissions.plan.manage', gate } as const;

const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'month');
const repRef = z.object({ id: uuid, code: z.string(), fullName: z.string() });
const planRef = z.object({ id: uuid, code: z.string(), name: z.string() });
const familyRef = z.object({ id: uuid, nameFr: z.string(), nameAr: z.string().nullable() });

// Plans ------------------------------------------------------------------------------------

/**
 * What the rate applies to. Deposits on crates and stamp duty never count.
 * `COLLECTED_AMOUNT`: the money, TVA included. `COLLECTED_HT`: the same without TVA.
 * `COLLECTED_MARGIN`: the margin in it, once the goods have a known cost.
 */
export const commissionBasis = z.enum(['COLLECTED_AMOUNT', 'COLLECTED_HT', 'COLLECTED_MARGIN']);
/**
 * `PROGRESSIVE`: each slice of the month has its own rate, like income tax.
 * `WHOLE`: the rate that is reached applies to the whole month.
 */
export const commissionTierMode = z.enum(['PROGRESSIVE', 'WHOLE']);

const rate = z
  .string()
  .regex(/^\d{1,3}(\.\d{1,4})?$/, 'rate')
  .refine((value) => !/^(100\.0*[1-9]|10[1-9]|1[1-9]\d|[2-9]\d\d)/.test(value), 'rate');
const tier = z.strictObject({ from: positiveDecimalString, rate });

/** One scale of rates. The month of each scale is counted apart. */
const ladder = z.strictObject({
  /** Products of this family and of the families under it. Null: everything else. */
  familyId: uuid.nullable(),
  /** The first tier starts at 0. */
  tiers: z.array(tier).min(1).max(20),
});

export const commissionAssignment = z.object({
  id: uuid,
  rep: repRef,
  validFrom: fiscalDate,
  validTo: fiscalDate.nullable(),
  /** Shown beside what was collected. It changes no amount. */
  monthlyTarget: decimalString.nullable(),
});
export const commissionPlan = z.object({
  ...planRef.shape,
  basis: commissionBasis,
  tierMode: commissionTierMode,
  ladders: z.array(z.object({ family: familyRef.nullable(), tiers: z.array(tier) })),
  assignments: z.array(commissionAssignment),
  archived: z.boolean(),
  version,
});
export type CommissionPlan = z.infer<typeof commissionPlan>;

const planFields = {
  name: z.string().trim().min(1).max(160),
  basis: commissionBasis,
  tierMode: commissionTierMode,
  ladders: z.array(ladder).min(1).max(20),
};

export const commissionPlans = {
  list: endpoint({
    id: 'commissionPlans.list',
    method: 'GET',
    path: '/api/v1/commission-plans',
    access: readPlans,
    query: z.strictObject({ archived: z.enum(['true', 'false']).optional() }),
    response: z.object({ items: z.array(commissionPlan) }),
  }),
  create: endpoint({
    id: 'commissionPlans.create',
    method: 'POST',
    path: '/api/v1/commission-plans',
    access: managePlans,
    body: z.strictObject({ code: z.string().trim().min(1).max(30), ...planFields }),
    response: commissionPlan,
    status: 201,
    idempotent: true,
  }),
  /** Months already validated keep the terms they were validated with. */
  update: endpoint({
    id: 'commissionPlans.update',
    method: 'PATCH',
    path: '/api/v1/commission-plans/:id',
    access: managePlans,
    params: idParams,
    body: z.strictObject({
      version,
      name: planFields.name.optional(),
      basis: planFields.basis.optional(),
      tierMode: planFields.tierMode.optional(),
      ladders: planFields.ladders.optional(),
      /** Everyone on the plan leaves it today. */
      archived: z.boolean().optional(),
    }),
    response: commissionPlan,
  }),
  assign: endpoint({
    id: 'commissionPlans.assign',
    method: 'POST',
    path: '/api/v1/commission-plans/:id/assignments',
    access: managePlans,
    params: idParams,
    body: z.strictObject({
      salesRepId: uuid,
      validFrom: fiscalDate,
      validTo: fiscalDate.nullable().optional(),
      monthlyTarget: positiveDecimalString.nullable().optional(),
    }),
    response: commissionPlan,
    status: 201,
    idempotent: true,
  }),
  updateAssignment: endpoint({
    id: 'commissionPlans.updateAssignment',
    method: 'PATCH',
    path: '/api/v1/commission-plans/:id/assignments/:assignmentId',
    access: managePlans,
    params: idParams.extend({ assignmentId: uuid }),
    body: z.strictObject({
      validTo: fiscalDate.nullable().optional(),
      monthlyTarget: positiveDecimalString.nullable().optional(),
    }),
    response: commissionPlan,
  }),
};

// Months -----------------------------------------------------------------------------------

/**
 * `OPEN`: still moving. `TO_PAY`: validated. `NOTHING_DUE`: validated, and what is left to take
 * back goes to the next month. `PAID`: by treasury or on a payslip.
 */
export const commissionState = z.enum(['OPEN', 'TO_PAY', 'NOTHING_DUE', 'PAID']);

export const commissionRow = z.object({
  rep: repRef,
  plan: planRef,
  state: commissionState,
  /** Null while the month is open. */
  statementId: uuid.nullable(),
  /** Money of the month, TVA included, minus what was given back. */
  collected: decimalString,
  /** What the rates apply to. Null for the person's own view of a plan on the margin. */
  base: decimalString.nullable(),
  commission: decimalString,
  /** What earlier months gain or lose, for example after a bounced check. */
  adjustment: decimalString,
  /** Entered by hand when the month was validated. */
  correction: decimalString,
  /** Left to take back from the previous month. Zero or negative. */
  carriedIn: decimalString,
  /** The sum of the four. */
  total: decimalString,
  /** `total`, or zero when it is negative. */
  payable: decimalString,
  target: decimalString.nullable(),
  /** Checks held, whose commission starts when the bank pays. */
  waiting: decimalString,
  /** An earlier month that has to be validated first. */
  blockedBy: month.nullable(),
});
export type CommissionRow = z.infer<typeof commissionRow>;

/**
 * `COLLECTED`: money that paid an invoice. `GIVEN_BACK`: money returned to the client, or moved
 * to another invoice, after an avoir. `REVERSED`: a payment that was undone, for example a
 * check that came back.
 */
export const commissionLineKind = z.enum(['COLLECTED', 'GIVEN_BACK', 'REVERSED']);
export const commissionLine = z.object({
  kind: commissionLineKind,
  /** The day it counts for. */
  date: fiscalDate,
  /** The month whose commission it changes. */
  month,
  document: z.object({ id: uuid, number: z.string(), type: z.enum(['FACTURE', 'AVOIR']) }),
  client: z.string(),
  /** Signed. */
  collected: decimalString,
  base: decimalString.nullable(),
});

const slice = z.object({
  from: decimalString,
  rate: decimalString,
  base: decimalString,
  amount: decimalString,
});
export const commissionDetail = commissionRow.extend({
  month,
  basis: commissionBasis,
  tierMode: commissionTierMode,
  ladders: z.array(
    z.object({
      family: familyRef.nullable(),
      /** The whole scale, to show how far the next tier is. */
      tiers: z.array(tier),
      base: decimalString.nullable(),
      amount: decimalString,
      slices: z.array(slice.extend({ base: decimalString.nullable() })),
    }),
  ),
  adjustments: z.array(
    z.object({ month, before: decimalString, after: decimalString, amount: decimalString }),
  ),
  correctionReason: z.string().nullable(),
  lines: z.array(commissionLine),
  /** Money that will count later, and why it does not yet. */
  pending: z.array(
    z.object({
      reason: z.enum(['CHECK_NOT_CASHED', 'COST_UNKNOWN']),
      document: commissionLine.shape.document,
      client: z.string(),
      amount: decimalString,
    }),
  ),
  validatedAt: instant.nullable(),
  validatedBy: z.string().nullable(),
  paidBy: z.enum(['TREASURY', 'PAYROLL']).nullable(),
  /** This rep is an employee, so the commission is paid on the payslip. */
  viaPayroll: z.boolean(),
});
export type CommissionDetail = z.infer<typeof commissionDetail>;

const one = z.strictObject({ month, salesRepId: uuid, planId: uuid });

export const commissions = {
  month: endpoint({
    id: 'commissions.month',
    method: 'GET',
    path: '/api/v1/commissions/:month',
    access: read,
    params: z.strictObject({ month }),
    response: z.object({
      /** False while the month is running. */
      canValidate: z.boolean(),
      items: z.array(commissionRow),
      totals: commissionRow.pick({ collected: true, total: true, payable: true, waiting: true }),
    }),
  }),
  detail: endpoint({
    id: 'commissions.detail',
    method: 'GET',
    path: '/api/v1/commissions/:month/reps/:salesRepId/plans/:planId',
    access: read,
    params: one,
    response: commissionDetail,
  }),
  /** The signed-in person's own months. Empty when they are not a rep. */
  mine: endpoint({
    id: 'commissions.mine',
    method: 'GET',
    path: '/api/v1/commissions/:month/mine',
    access: { audience: 'tenant', permission: 'commissions.own.read', gate },
    params: z.strictObject({ month }),
    response: z.object({ items: z.array(commissionDetail) }),
  }),
  /** All or nothing. `expected` is the total on the screen, without the correction. */
  validate: endpoint({
    id: 'commissions.validate',
    method: 'POST',
    path: '/api/v1/commissions/:month/validate',
    access: validate,
    params: z.strictObject({ month }),
    body: z.strictObject({
      items: z
        .array(
          z.strictObject({
            salesRepId: uuid,
            planId: uuid,
            expected: decimalString,
            correction: z
              .strictObject({ amount: decimalString, reason: z.string().trim().min(5).max(500) })
              .optional(),
          }),
        )
        .min(1)
        .max(200),
    }),
    response: z.object({ items: z.array(commissionRow) }),
    status: 201,
    idempotent: true,
  }),
  /** For a rep who is not paid through payroll. Recorded as an expense in treasury. */
  pay: endpoint({
    id: 'commissions.pay',
    method: 'POST',
    path: '/api/v1/commission-statements/:id/payment',
    access: { audience: 'tenant', permission: 'commissions.statement.pay', gate },
    params: idParams,
    body: z.strictObject({
      accountId: uuid,
      categoryId: uuid,
      mode: paymentMethod,
      reference: z.string().trim().min(1).max(120).optional(),
    }),
    response: commissionRow,
    status: 201,
    idempotent: true,
  }),
};
