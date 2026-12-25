import { z } from 'zod';
import { decimalString, fiscalDate, uuid } from './primitives.js';
import type { Gate } from './entitlements.js';

/**
 * What the owner is told, as facts. The sentence is written where it is read, by
 * `alertText` in packages/i18n: on the screens, in Telegram and in WhatsApp.
 */
const goods = { name: z.string(), nameAr: z.string().nullable() };
const document = {
  documentId: uuid,
  documentType: z.enum(['BL', 'FACTURE', 'AVOIR']),
  number: z.string(),
  partnerName: z.string(),
};

/** Lists inside an alert stop here. The count says how many there are. */
export const ALERT_LIST = 200;

export const ALERT_FACTS = {
  /** An avoir that cancels an invoice, or gives all of it back. */
  VOIDED_SALE: z.object({
    ...document,
    /** Number of the invoice. */
    corrects: z.string().nullable(),
    ttc: decimalString,
    by: z.string().nullable(),
  }),
  BELOW_COST: z.object({
    ...document,
    count: z.int(),
    lines: z.array(z.object({ ...goods, loss: decimalString })),
    /** What all these lines lose together, before tax. Positive. */
    loss: decimalString,
    by: z.string().nullable(),
    /** The supervisor who let it pass, when a rule asked for one. */
    approvedBy: z.string().nullable(),
  }),
  CREDIT_OVERRIDE: z.object({
    ...document,
    ttc: decimalString,
    approvedBy: z.string(),
  }),
  BOUNCED_CHECK: z.object({
    instrumentId: uuid,
    number: z.string(),
    partnerName: z.string(),
    amount: decimalString,
  }),
  CASH_DIFFERENCE: z.object({
    accountName: z.string(),
    date: fiscalDate,
    counted: decimalString,
    /** Signed: negative when cash is missing. */
    difference: decimalString,
  }),
  LOW_STOCK: z.object({
    count: z.int(),
    products: z.array(z.object({ productId: uuid, ...goods })),
  }),
  EXPIRING_LOT: z.object({
    count: z.int(),
    days: z.int(),
    /** At the average cost. Null for a person who may not see costs. */
    value: decimalString.nullable(),
    lots: z.array(
      z.object({ lotId: uuid, ...goods, lotNumber: z.string(), expiresOn: fiscalDate }),
    ),
  }),
  /** The verifier found a record that no longer matches its proof. */
  INTEGRITY: z.object({ findings: z.int() }),
  DAILY_DIGEST: z.object({
    date: fiscalDate,
    ttc: decimalString,
    ht: decimalString,
    invoices: z.int(),
    margin: decimalString.nullable(),
    /** Percent of the turnover before tax. */
    marginRate: decimalString.nullable(),
    cash: decimalString,
    bank: decimalString,
    checks: decimalString,
    overdue: decimalString,
    /** Other alerts of the day. */
    alerts: z.int(),
    /** Cashboxes with money that no closing covers yet. */
    notClosed: z.array(z.string()),
  }),
} as const;
export type AlertCode = keyof typeof ALERT_FACTS;
export const ALERT_CODES = Object.keys(ALERT_FACTS) as [AlertCode, ...AlertCode[]];

type Facts = {
  [C in AlertCode]: { readonly code: C; readonly data: z.output<(typeof ALERT_FACTS)[C]> };
};
export type AlertFacts = Facts[AlertCode];

export const alertSeverity = z.enum(['INFO', 'WARNING', 'CRITICAL']);
export type AlertSeverity = z.infer<typeof alertSeverity>;

export interface AlertRuleDefinition {
  readonly severity: AlertSeverity;
  readonly gate?: Gate;
  /** The amount below which nothing is said, in dinars. Absent: the rule has none. */
  readonly threshold?: string;
  /** How far ahead to look. */
  readonly days?: 30 | 60 | 90;
  /** Algiers time at which the digest leaves when a cashbox is still open. */
  readonly sendAt?: string;
  /** Its facts tell what goods cost, so reading them needs `inventory.cost.read`. */
  readonly revealsCost?: true;
}
/** Every company starts with these, all on. */
export const ALERT_RULES: Readonly<Record<AlertCode, AlertRuleDefinition>> = {
  DAILY_DIGEST: { severity: 'INFO', sendAt: '20:30' },
  VOIDED_SALE: { severity: 'WARNING', threshold: '0.0000' },
  BELOW_COST: { severity: 'WARNING', threshold: '0.0000', revealsCost: true },
  CREDIT_OVERRIDE: { severity: 'WARNING', threshold: '0.0000' },
  BOUNCED_CHECK: {
    severity: 'CRITICAL',
    threshold: '0.0000',
    gate: { module: 'wholesale_core', flag: 'enable_check_portfolio' },
  },
  CASH_DIFFERENCE: { severity: 'CRITICAL', threshold: '0.0000' },
  LOW_STOCK: { severity: 'INFO' },
  EXPIRING_LOT: { severity: 'WARNING', days: 30, gate: { module: 'batch_fefo' } },
  INTEGRITY: { severity: 'CRITICAL' },
};

/** What a person who may not see costs can read of an alert. Null when nothing is left. */
export function withoutCosts(alert: AlertFacts): AlertFacts | null {
  if (ALERT_RULES[alert.code].revealsCost) return null;
  if (alert.code === 'DAILY_DIGEST') {
    return { code: alert.code, data: { ...alert.data, margin: null, marginRate: null } };
  }
  if (alert.code === 'EXPIRING_LOT') {
    return { code: alert.code, data: { ...alert.data, value: null } };
  }
  return alert;
}

/** Facts as they are stored or received. Null for a code or a shape this version does not know. */
export function parseAlert(alert: {
  readonly code: string;
  readonly data: unknown;
}): AlertFacts | null {
  if (!Object.hasOwn(ALERT_FACTS, alert.code)) return null;
  const code = alert.code as AlertCode;
  const read = ALERT_FACTS[code].safeParse(alert.data);
  return read.success ? ({ code, data: read.data } as AlertFacts) : null;
}
