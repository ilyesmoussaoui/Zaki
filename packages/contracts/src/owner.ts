import { z } from 'zod';
import { ALERT_CODES, alertSeverity } from './alerts.js';
import { endpoint } from './endpoint.js';
import { gated } from './gating.js';
import {
  decimalString,
  fiscalDate,
  idParams,
  instant,
  noContent,
  pageOf,
  pageQuery,
  positiveDecimalString,
  uuid,
  version,
} from './primitives.js';

const gate = { module: 'owner_alerts' } as const;
const CHECKS = { module: 'wholesale_core', flag: 'enable_check_portfolio' } as const;
const readBoard = { audience: 'tenant', permission: 'owner.dashboard.read', gate } as const;
const readAlerts = { audience: 'tenant', permission: 'owner.alert.read', gate } as const;
const manage = { audience: 'tenant', permission: 'owner.alert.manage', gate } as const;

const named = { name: z.string(), nameAr: z.string().nullable() };

export const ownerAlert = z.object({
  id: uuid,
  code: z.enum(ALERT_CODES),
  severity: alertSeverity,
  at: instant,
  /** `ALERT_FACTS[code]`. Read it with `parseAlert`. */
  data: z.record(z.string(), z.unknown()),
});
export type OwnerAlert = z.infer<typeof ownerAlert>;

const lotBand = z.object({
  count: z.int(),
  /** At the average cost. Absent for a person who may not see costs. */
  value: decimalString.optional(),
});

/** The company this evening, on one screen. Everything is read at `asOf`. */
export const ownerBoard = z.object({
  asOf: instant,
  date: fiscalDate,
  sales: z.object({
    /** Invoices less avoirs, both of the day. */
    ttc: decimalString,
    ht: decimalString,
    invoices: z.int(),
    avoirs: z.int(),
    avoirsTtc: decimalString,
    /** Validated delivery notes of the day that wait for their invoice. Not in the turnover. */
    deliveredTtc: decimalString,
    /** Absent for a person who may not see costs. */
    margin: z
      .object({
        amount: decimalString,
        /** Percent of the turnover before tax. Null on a day without sales. */
        rate: decimalString.nullable(),
        /** Invoices of vans whose cost is not known yet. They are left out of the margin. */
        waiting: z.int(),
      })
      .optional(),
  }),
  /** Fourteen days, today last. */
  days: z.array(z.object({ date: fiscalDate, ttc: decimalString })),
  /** Received from clients today, by where it went. */
  collected: z.object({
    total: decimalString,
    cash: decimalString,
    bank: decimalString,
    checks: gated(decimalString, CHECKS),
  }),
  /** What the company holds now. */
  holdings: z.object({
    cash: decimalString,
    bank: decimalString,
    checks: gated(decimalString, CHECKS),
  }),
  /** Seven days ahead, late ones included. */
  toPay: z.object({
    total: decimalString,
    count: z.int(),
    items: z.array(
      z.object({ id: uuid, supplier: z.object(named), dueDate: fiscalDate, amount: decimalString }),
    ),
  }),
  receivables: z.object({
    /** What clients owe, without their advances. */
    total: decimalString,
    notDue: decimalString,
    d0to30: decimalString,
    d31to60: decimalString,
    d61to90: decimalString,
    over90: decimalString,
    overdue: decimalString,
    /** Largest late debt first. */
    debtors: z.array(
      z.object({
        clientId: uuid,
        ...named,
        wilayaCode: z.string().nullable(),
        overdue: decimalString,
        daysLate: z.int(),
      }),
    ),
  }),
  lowStock: z.object({
    count: z.int(),
    items: z.array(
      z.object({
        productId: uuid,
        ...named,
        unit: z.string(),
        onHand: decimalString,
        minimum: decimalString,
        /** Days of sales left, at the pace of the last thirty. Null when nothing was sold. */
        daysLeft: z.int().nullable(),
      }),
    ),
  }),
  lots: gated(z.object({ expired: lotBand, d30: lotBand, d60: lotBand, d90: lotBand }), {
    module: 'batch_fefo',
  }),
  closings: z.array(
    z.object({
      accountId: uuid,
      ...named,
      isVan: z.boolean(),
      /** `LATE`: money of an earlier day is not closed. */
      state: z.enum(['CLOSED', 'OPEN', 'LATE']),
      /** Once closed. Signed: negative when cash is missing. */
      difference: decimalString.nullable(),
      /** The oldest day left open. */
      since: fiscalDate.nullable(),
    }),
  ),
  /** The latest of today, digests left out. Absent for a person who may not read alerts. */
  alerts: z.array(ownerAlert).optional(),
});
export type OwnerBoard = z.infer<typeof ownerBoard>;

export const ownerDashboard = {
  get: endpoint({
    id: 'owner.dashboard',
    method: 'GET',
    path: '/api/v1/owner/dashboard',
    access: readBoard,
    response: ownerBoard,
  }),
};

export const ownerAlerts = {
  list: endpoint({
    id: 'owner.alerts',
    method: 'GET',
    path: '/api/v1/owner/alerts',
    access: readAlerts,
    query: z.strictObject({
      cursor: pageQuery.shape.cursor,
      limit: pageQuery.shape.limit,
      code: z.enum(ALERT_CODES).optional(),
    }),
    response: pageOf(ownerAlert),
  }),
};

export const alertRule = z.object({
  id: uuid,
  code: z.enum(ALERT_CODES),
  severity: alertSeverity,
  isActive: z.boolean(),
  /** Null when the rule has no such setting. */
  threshold: decimalString.nullable(),
  days: z.int().nullable(),
  sendAt: z.string().nullable(),
  channelIds: z.array(uuid),
  version,
});
export type AlertRule = z.infer<typeof alertRule>;

export const alertRules = {
  list: endpoint({
    id: 'owner.alert-rules',
    method: 'GET',
    path: '/api/v1/owner/alert-rules',
    access: manage,
    response: z.object({ items: z.array(alertRule) }),
  }),
  update: endpoint({
    id: 'owner.alert-rules.update',
    method: 'PATCH',
    path: '/api/v1/owner/alert-rules/:id',
    access: manage,
    params: idParams,
    body: z.strictObject({
      version,
      isActive: z.boolean().optional(),
      threshold: positiveDecimalString.optional(),
      days: z.union([z.literal(30), z.literal(60), z.literal(90)]).optional(),
      sendAt: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'time')
        .optional(),
      /** Replaces the whole list. */
      channelIds: z.array(uuid).max(20).optional(),
    }),
    response: alertRule,
  }),
};

export const alertChannelKind = z.enum(['TELEGRAM', 'WHATSAPP', 'WEBHOOK']);
export type AlertChannelKind = z.infer<typeof alertChannelKind>;
export const alertChannel = z.object({
  id: uuid,
  kind: alertChannelKind,
  label: z.string(),
  /** The phone or the address. Null for Telegram, whose chat has no readable name. */
  target: z.string().nullable(),
  /** Messages stop when this person's account is closed. They are written in their language. */
  user: z.object({ id: uuid, fullName: z.string() }),
  /** Until then nothing but the confirmation is sent. */
  isConfirmed: z.boolean(),
  lastSentAt: instant.nullable(),
  /** Why the latest message did not arrive, while no later one has. */
  problem: z.enum(['REFUSED', 'UNREACHABLE', 'BLOCKED']).nullable(),
});
export type AlertChannel = z.infer<typeof alertChannel>;

const TELEGRAM = { module: 'owner_alerts', flag: 'enable_telegram_owner_alerts' } as const;
const WHATSAPP = { module: 'owner_alerts', flag: 'enable_whatsapp_owner_alerts' } as const;
const label = z.string().trim().min(2).max(120);

export const alertChannels = {
  list: endpoint({
    id: 'owner.alert-channels',
    method: 'GET',
    path: '/api/v1/owner/alert-channels',
    access: manage,
    response: z.object({
      items: z.array(alertChannel),
      /** What this installation can send with. */
      available: z.array(alertChannelKind),
    }),
  }),
  addTelegram: endpoint({
    id: 'owner.alert-channels.telegram',
    method: 'POST',
    path: '/api/v1/owner/alert-channels/telegram',
    access: { ...manage, gate: TELEGRAM },
    body: z.strictObject({ label }),
    status: 201,
    /** Opening the link in Telegram and pressing Start confirms the channel. */
    response: z.object({ channel: alertChannel, link: z.url(), expiresAt: instant }),
  }),
  addWhatsapp: endpoint({
    id: 'owner.alert-channels.whatsapp',
    method: 'POST',
    path: '/api/v1/owner/alert-channels/whatsapp',
    access: { ...manage, gate: WHATSAPP },
    body: z.strictObject({
      label,
      /** International, for example `+213550123456`. */
      phone: z.string().regex(/^\+[1-9]\d{7,14}$/, 'phone'),
    }),
    status: 201,
    /** A code goes to the phone. `confirm` takes it. */
    response: z.object({ channel: alertChannel, expiresAt: instant }),
  }),
  confirm: endpoint({
    id: 'owner.alert-channels.confirm',
    method: 'POST',
    path: '/api/v1/owner/alert-channels/:id/confirm',
    access: { ...manage, gate: WHATSAPP },
    params: idParams,
    body: z.strictObject({ code: z.string().regex(/^\d{6}$/, 'code') }),
    response: alertChannel,
  }),
  addWebhook: endpoint({
    id: 'owner.alert-channels.webhook',
    method: 'POST',
    path: '/api/v1/owner/alert-channels/webhook',
    access: manage,
    body: z.strictObject({ label, url: z.url({ protocol: /^https?$/ }).max(400) }),
    status: 201,
    /** Signs every message. Shown again with `secret`. */
    response: z.object({ channel: alertChannel, secret: z.string() }),
  }),
  secret: endpoint({
    id: 'owner.alert-channels.secret',
    method: 'POST',
    path: '/api/v1/owner/alert-channels/:id/secret',
    access: manage,
    params: idParams,
    response: z.object({ secret: z.string() }),
  }),
  test: endpoint({
    id: 'owner.alert-channels.test',
    method: 'POST',
    path: '/api/v1/owner/alert-channels/:id/test',
    access: manage,
    params: idParams,
    /** Sent before the answer. A refusal is `owner.message_not_delivered`. */
    response: alertChannel,
  }),
  remove: endpoint({
    id: 'owner.alert-channels.remove',
    method: 'DELETE',
    path: '/api/v1/owner/alert-channels/:id',
    access: manage,
    params: idParams,
    status: 204,
    response: noContent,
  }),
};
