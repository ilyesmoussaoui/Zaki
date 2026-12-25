import {
  ALERT_CODES,
  ALERT_RULES,
  parseAlert,
  type AlertCode,
  type AlertFacts,
} from '@zaki/contracts';
import { z } from 'zod';
import type { Prisma, TenantTx } from '../../../../platform/database/index.js';
import type { IsoDate } from '../domain/calendar.js';
import type { Company } from './figures.js';

const settings = z.object({ days: z.int().optional(), sendAt: z.string().optional() });
const withChannels = {
  alertRuleChannels: {
    select: { channelId: true, channel: { select: { isActive: true, verifiedAt: true } } },
  },
} satisfies Prisma.AlertRuleInclude;
type Stored = Prisma.AlertRuleGetPayload<{ include: typeof withChannels }>;

export interface Rule {
  readonly id: string;
  readonly code: AlertCode;
  readonly isActive: boolean;
  readonly threshold: string | null;
  readonly days: number | null;
  readonly sendAt: string | null;
  readonly channelIds: readonly string[];
  /** Those of them that are confirmed. */
  readonly recipients: readonly string[];
  readonly version: number;
  readonly createdAt: Date;
}
const isCode = (code: string): code is AlertCode => Object.hasOwn(ALERT_RULES, code);

function ruleOf(row: Stored): Rule | [] {
  if (!isCode(row.code)) return [];
  const definition = ALERT_RULES[row.code];
  const own = settings.parse(row.parameters);
  const channels = row.alertRuleChannels.filter((link) => link.channel.isActive);
  return {
    id: row.id,
    code: row.code,
    isActive: row.isActive,
    threshold: definition.threshold === undefined ? null : (row.threshold?.toFixed(4) ?? '0.0000'),
    days: own.days ?? definition.days ?? null,
    sendAt: own.sendAt ?? definition.sendAt ?? null,
    channelIds: channels.map((link) => link.channelId),
    recipients: channels.filter((link) => link.channel.verifiedAt).map((link) => link.channelId),
    version: row.version,
    createdAt: row.createdAt,
  };
}

const read = async (tx: TenantTx, c: Company): Promise<Rule[]> => {
  const rows = await tx.alertRule.findMany({
    where: { scopeDossierId: c.dossierId },
    include: withChannels,
  });
  return rows
    .flatMap(ruleOf)
    .sort((a, b) => ALERT_CODES.indexOf(a.code) - ALERT_CODES.indexOf(b.code));
};

/**
 * The rules of a company. The first call writes them, all on. The owner's channels hear of a
 * new company at once; anyone else's are added by hand, since they may not work there.
 */
export async function rulesOf(
  tx: TenantTx,
  c: Company,
  now: Date,
  mayWrite = true,
): Promise<Rule[]> {
  const rules = await read(tx, c);
  const missing = ALERT_CODES.filter((code) => !rules.some((rule) => rule.code === code));
  if (missing.length === 0 || !mayWrite) return rules;
  const created = await tx.alertRule.createManyAndReturn({
    data: missing.map((code) => ({
      tenantId: c.tenantId,
      scopeDossierId: c.dossierId,
      code,
      severity: ALERT_RULES[code].severity,
      threshold: ALERT_RULES[code].threshold ?? null,
      createdAt: now,
    })),
    skipDuplicates: true,
    select: { id: true },
  });
  const channels = await tx.alertChannel.findMany({
    where: { isActive: true, user: { isTenantOwner: true } },
    select: { id: true },
  });
  await subscribe(tx, c.tenantId, {
    ruleIds: created.map((rule) => rule.id),
    channelIds: channels.map((channel) => channel.id),
  });
  return read(tx, c);
}

export async function subscribe(
  tx: TenantTx,
  tenantId: string,
  links: { readonly ruleIds: readonly string[]; readonly channelIds: readonly string[] },
): Promise<void> {
  await tx.alertRuleChannel.createMany({
    data: links.ruleIds.flatMap((ruleId) =>
      links.channelIds.map((channelId) => ({ tenantId, ruleId, channelId })),
    ),
    skipDuplicates: true,
  });
}

export interface NewAlert {
  readonly facts: AlertFacts;
  /** The same key is told once per rule. */
  readonly key: string;
  readonly entity?: { readonly type: string; readonly id: string };
}
/** Writes the alert, and one message per channel. False when it was already told. */
export async function insertAlert(
  tx: TenantTx,
  c: Company,
  rule: Rule,
  alert: NewAlert,
  now: Date,
): Promise<boolean> {
  const [event] = await tx.alertEvent.createManyAndReturn({
    data: [
      {
        tenantId: c.tenantId,
        ruleId: rule.id,
        scopeDossierId: c.dossierId,
        severity: ALERT_RULES[rule.code].severity,
        entityType: alert.entity?.type ?? null,
        entityId: alert.entity?.id ?? null,
        payload: alert.facts as unknown as Prisma.InputJsonObject,
        dedupeKey: alert.key,
        createdAt: now,
      },
    ],
    skipDuplicates: true,
    select: { id: true },
  });
  if (!event) return false;
  await tx.alertDelivery.createMany({
    data: rule.recipients.map((channelId) => ({
      tenantId: c.tenantId,
      eventId: event.id,
      channelId,
      dueAt: now,
    })),
  });
  return true;
}

const storedFacts = z.object({ code: z.string(), data: z.unknown() });
export const factsOf = (payload: unknown): AlertFacts | null => {
  const stored = storedFacts.safeParse(payload);
  return stored.success ? parseAlert(stored.data) : null;
};

export interface AlertRow {
  readonly id: string;
  readonly at: Date;
  readonly facts: AlertFacts;
}
export async function latestAlert(tx: TenantTx, rule: Rule): Promise<AlertRow | null> {
  const row = await tx.alertEvent.findFirst({
    where: { ruleId: rule.id },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
  });
  const facts = row && factsOf(row.payload);
  return row && facts ? { id: row.id, at: row.createdAt, facts } : null;
}

export async function wasTold(tx: TenantTx, rule: Rule, key: string): Promise<boolean> {
  return (await tx.alertEvent.count({ where: { ruleId: rule.id, dedupeKey: key } })) > 0;
}

export interface AlertFilter {
  readonly codes: readonly AlertCode[];
  readonly limit: number;
  readonly after?: { readonly at: string; readonly id: string } | undefined;
  readonly from?: Date;
}
/** Latest first. One more than `limit` when there are others. */
export async function listAlerts(tx: TenantTx, c: Company, f: AlertFilter): Promise<AlertRow[]> {
  const rows = await tx.alertEvent.findMany({
    where: {
      scopeDossierId: c.dossierId,
      rule: { code: { in: [...f.codes] } },
      ...(f.from ? { createdAt: { gte: f.from } } : {}),
      ...(f.after
        ? {
            OR: [
              { createdAt: { lt: new Date(f.after.at) } },
              { createdAt: new Date(f.after.at), id: { lt: f.after.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: f.limit + 1,
  });
  return rows.flatMap((row) => {
    const facts = factsOf(row.payload);
    return facts ? { id: row.id, at: row.createdAt, facts } : [];
  });
}

/** Algeria keeps UTC+1 all year. */
export const startOfDay = (date: IsoDate): Date => new Date(`${date}T00:00:00+01:00`);

export const countAlerts = (tx: TenantTx, c: Company, date: IsoDate): Promise<number> =>
  tx.alertEvent.count({
    where: {
      scopeDossierId: c.dossierId,
      rule: { code: { not: 'DAILY_DIGEST' } },
      createdAt: {
        gte: startOfDay(date),
        lt: new Date(startOfDay(date).getTime() + 86_400_000),
      },
    },
  });
