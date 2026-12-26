import { ALERT_RULES, isOpen, type api, type EntitlementSnapshot } from '@zaki/contracts';
import { alertText } from '@zaki/i18n';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../../platform/database/index.js';
import { AppError, type TenantContext } from '../../../../platform/kernel/index.js';
import { NotDelivered, type Message } from '../channels/channel.js';
import { botName, sendTelegram } from '../channels/telegram.js';
import { isAllowed, sendWebhook } from '../channels/webhook.js';
import { sendCode, sendWhatsapp } from '../channels/whatsapp.js';
import type { OwnerDeps } from '../ports.js';
import { rulesOf, subscribe } from '../repository/alerts.js';
import * as store from '../repository/channels.js';

type Channel = z.input<typeof api.alertChannel>;
type Kind = api.AlertChannelKind;

const LINK_MINUTES = 15;
const CODE_TRIES = 5;
/** Each number costs a paid message, and may belong to a stranger. */
const NUMBERS_PER_DAY = 10;

export const KIND_GATES = {
  TELEGRAM: { module: 'owner_alerts', flag: 'enable_telegram_owner_alerts' },
  WHATSAPP: { module: 'owner_alerts', flag: 'enable_whatsapp_owner_alerts' },
  WEBHOOK: { module: 'owner_alerts' },
} as const;
export const isKindOpen = (kind: string, snapshot: EntitlementSnapshot): boolean =>
  Object.hasOwn(KIND_GATES, kind) && isOpen(KIND_GATES[kind as Kind], snapshot);

const isKind = (kind: string): kind is Kind => Object.hasOwn(KIND_GATES, kind);
/** Messages are in French unless the person reads Zaki in Arabic. */
export const languageOf = (locale: string | undefined): 'fr' | 'ar' =>
  locale === 'ar' ? 'ar' : 'fr';

async function present(tx: TenantTx, row: store.ChannelRow): Promise<Channel> {
  if (!isKind(row.kind) || !row.user) throw new Error(`Channel ${row.id} is of an unknown kind`);
  const { lastSentAt, problem } = await store.stateOf(tx, row.id);
  return {
    id: row.id,
    kind: row.kind,
    label: row.label,
    target: row.kind === 'TELEGRAM' ? null : row.target,
    user: { id: row.user.id, fullName: row.user.fullName },
    isConfirmed: row.verifiedAt !== null,
    lastSentAt: lastSentAt?.toISOString() ?? null,
    problem,
  };
}

export const listChannels = (deps: OwnerDeps, ctx: TenantContext) =>
  deps.db.withTenant(ctx, async (tx) => {
    const items: Channel[] = [];
    for (const row of await store.findChannels(tx)) {
      if (isKindOpen(row.kind, ctx.entitlements)) items.push(await present(tx, row));
    }
    const installed = {
      TELEGRAM: deps.messaging.telegram !== null,
      WHATSAPP: deps.messaging.whatsapp !== null,
      WEBHOOK: true,
    };
    const available = (Object.keys(installed) as Kind[]).filter(
      (kind) => installed[kind] && isKindOpen(kind, ctx.entitlements),
    );
    return { items, available };
  });

/**
 * Messages carry margins, so only a person who may see costs decides where they go. The same
 * rights are checked again whenever a message leaves.
 */
function mayAdd(ctx: TenantContext): void {
  if (!ctx.can('inventory.cost.read') || !ctx.can('owner.alert.read'))
    throw new AppError('auth.forbidden');
}

async function add(
  tx: TenantTx,
  ctx: TenantContext,
  input: {
    readonly kind: Kind;
    readonly label: string;
    readonly target: string;
    readonly verifiedAt?: Date;
    readonly linkCodeHash?: string;
    readonly linkExpiresAt?: Date;
  },
): Promise<store.ChannelRow> {
  const { tenantId, now } = ctx;
  const row = await store.insertChannel(tx, {
    ...input,
    tenantId,
    userId: ctx.identity.userId,
    createdAt: now,
  });
  // Every alert of the companies whose alerts this person already manages.
  for (const [dossierId, permissions] of ctx.identity.dossiers) {
    if (!permissions.has('owner.alert.manage')) continue;
    const rules = await rulesOf(tx, { tenantId, dossierId }, now);
    await subscribe(tx, tenantId, { ruleIds: rules.map((r) => r.id), channelIds: [row.id] });
  }
  await recordAudit(tx, ctx, {
    action: 'owner.alert_channel.added',
    entityType: 'alert_channel',
    entityId: row.id,
    after: { kind: input.kind, label: input.label, target: input.target },
  });
  return row;
}

const expiry = (now: Date) => new Date(now.getTime() + LINK_MINUTES * 60_000);
export const hashOfLink = (code: string): string => createHash('sha256').update(code).digest('hex');

export async function addTelegram(deps: OwnerDeps, input: { label: string }, ctx: TenantContext) {
  mayAdd(ctx);
  const { telegram } = deps.messaging;
  if (!telegram) throw new AppError('owner.channel_unavailable');
  const bot = await delivering(deps, () => botName(telegram));
  // The bot serves every customer, so the link says whose it is. Telegram allows 64 characters.
  const code = Buffer.concat([
    Buffer.from(ctx.tenantId.replaceAll('-', ''), 'hex'),
    randomBytes(18),
  ]).toString('base64url');
  const linkExpiresAt = expiry(ctx.now);
  const channel = await deps.db.withTenant(ctx, async (tx) =>
    present(
      tx,
      await add(tx, ctx, {
        ...{ kind: 'TELEGRAM', label: input.label, target: '', linkExpiresAt },
        linkCodeHash: hashOfLink(code),
      }),
    ),
  );
  return {
    channel,
    link: `https://t.me/${bot}?start=${code}`,
    expiresAt: linkExpiresAt.toISOString(),
  };
}

const hashOfCode = (deps: OwnerDeps, phone: string, code: string) =>
  createHmac('sha256', deps.signingKey).update(`code:${phone}:${code}`).digest('hex');

export async function addWhatsapp(
  deps: OwnerDeps,
  { label, phone }: { label: string; phone: string },
  ctx: TenantContext,
) {
  mayAdd(ctx);
  const { whatsapp } = deps.messaging;
  if (!whatsapp) throw new AppError('owner.channel_unavailable');
  const code = String(randomInt(1_000_000)).padStart(6, '0');
  const linkExpiresAt = expiry(ctx.now);
  const channel = await deps.db.withTenant(ctx, async (tx) => {
    const since = new Date(ctx.now.getTime() - 86_400_000);
    const recent = await tx.alertChannel.count({
      where: { kind: 'WHATSAPP', createdAt: { gte: since } },
    });
    if (recent >= NUMBERS_PER_DAY) throw new AppError('request.rate_limited');
    const row = await add(tx, ctx, {
      ...{ kind: 'WHATSAPP', label, target: phone, linkExpiresAt },
      linkCodeHash: hashOfCode(deps, phone, code),
    });
    return present(tx, row);
  });
  try {
    await delivering(deps, () => sendCode(whatsapp, phone, code, languageOf(ctx.identity.locale)));
  } catch (error) {
    await deps.db.withTenant(ctx, (tx) => store.removeChannel(tx, channel.id, ctx.now));
    throw error;
  }
  return { channel, expiresAt: linkExpiresAt.toISOString() };
}

export async function confirmWhatsapp(
  deps: OwnerDeps,
  id: string,
  code: string,
  ctx: TenantContext,
): Promise<Channel> {
  // A wrong try is counted and committed before it is refused.
  const channel = await deps.db.withTenant(ctx, async (tx) => {
    const row = await store.findChannel(tx, id);
    if (!row || row.kind !== 'WHATSAPP') throw new AppError('resource.not_found');
    if (row.verifiedAt) return present(tx, row);
    // Counting first makes two answers at the same time two tries.
    const { count } = await tx.alertChannel.updateMany({
      where: {
        id,
        linkAttempts: { lt: CODE_TRIES },
        linkExpiresAt: { gt: ctx.now },
        linkCodeHash: { not: null },
      },
      data: { linkAttempts: { increment: 1 } },
    });
    const expected = Buffer.from(row.linkCodeHash ?? '');
    const given = Buffer.from(hashOfCode(deps, row.target, code));
    const isRight = expected.length === given.length && timingSafeEqual(expected, given);
    if (count === 0 || !isRight) return null;
    const confirmed = await tx.alertChannel.update({
      where: { tenantId_id: { tenantId: ctx.tenantId, id } },
      data: { verifiedAt: ctx.now, linkCodeHash: null, linkExpiresAt: null },
    });
    return present(tx, { ...row, ...confirmed });
  });
  if (!channel) throw new AppError('owner.code_refused');
  return channel;
}

/** Derived, so it is stored nowhere. A customer who moves to their own server gets new ones. */
const secretOf = (deps: OwnerDeps, tenantId: string, channelId: string): string =>
  createHmac('sha256', deps.signingKey).update(`webhook:${tenantId}:${channelId}`).digest('hex');

export async function addWebhook(
  deps: OwnerDeps,
  { label, url }: { label: string; url: string },
  ctx: TenantContext,
) {
  mayAdd(ctx);
  if (!(await isAllowed(url, deps.messaging.privateAddresses))) {
    throw new AppError('owner.address_refused');
  }
  const channel = await deps.db.withTenant(ctx, async (tx) =>
    present(tx, await add(tx, ctx, { kind: 'WEBHOOK', label, target: url, verifiedAt: ctx.now })),
  );
  return { channel, secret: secretOf(deps, ctx.tenantId, channel.id) };
}

async function openChannel(deps: OwnerDeps, id: string, ctx: TenantContext) {
  const row = await deps.db.withTenant(ctx, (tx) => store.findChannel(tx, id));
  if (!row || !isKindOpen(row.kind, ctx.entitlements)) throw new AppError('resource.not_found');
  return row;
}

export async function readSecret(deps: OwnerDeps, id: string, ctx: TenantContext) {
  const row = await openChannel(deps, id, ctx);
  if (row.kind !== 'WEBHOOK') throw new AppError('resource.not_found');
  return { secret: secretOf(deps, ctx.tenantId, id) };
}

/** Sends one message to one channel, whatever its kind. Throws `NotDelivered`. */
export async function sendTo(
  deps: OwnerDeps,
  channel: Pick<store.ChannelRow, 'id' | 'tenantId' | 'kind' | 'target'>,
  message: Message,
): Promise<void> {
  const { telegram, whatsapp, privateAddresses } = deps.messaging;
  if (channel.kind === 'TELEGRAM' && telegram) {
    return sendTelegram(telegram, channel.target, message);
  }
  if (channel.kind === 'WHATSAPP' && whatsapp) {
    return sendWhatsapp(whatsapp, channel.target, message);
  }
  if (channel.kind === 'WEBHOOK') {
    const secret = secretOf(deps, channel.tenantId, channel.id);
    const target = { url: channel.target, secret, privateAddresses };
    return sendWebhook(target, message, deps.clock());
  }
  throw new NotDelivered('UNREACHABLE', `This installation has no ${channel.kind}`);
}

/** The person hears that it failed. Why goes to the journal of the installation. */
async function delivering<T>(deps: OwnerDeps, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof NotDelivered)) throw error;
    deps.log.info({ reason: error.message }, 'A message to an owner was refused');
    throw new AppError('owner.message_not_delivered');
  }
}

export async function testChannel(
  deps: OwnerDeps,
  id: string,
  ctx: TenantContext,
): Promise<Channel> {
  const row = await openChannel(deps, id, ctx);
  if (!row.verifiedAt) throw new AppError('owner.channel_not_confirmed');
  const { legalName } = await deps.db.withTenant(ctx, (tx) =>
    tx.dossier.findFirstOrThrow({
      where: ctx.dossierId ? { id: ctx.dossierId } : {},
      select: { legalName: true },
    }),
  );
  const locale = languageOf(row.user?.locale);
  const at = ctx.now.toISOString();
  await delivering(deps, () =>
    sendTo(deps, row, {
      id: ctx.requestId,
      company: legalName,
      locale,
      text: alertText('TEST', locale),
      alert: { code: 'TEST', severity: 'INFO', at, data: {} },
    }),
  );
  return deps.db.withTenant(ctx, (tx) => present(tx, row));
}

export async function removeChannel(deps: OwnerDeps, id: string, ctx: TenantContext) {
  const row = await openChannel(deps, id, ctx);
  await deps.db.withTenant(ctx, async (tx) => {
    if (!(await store.removeChannel(tx, id, ctx.now))) return;
    await recordAudit(tx, ctx, {
      action: 'owner.alert_channel.removed',
      entityType: 'alert_channel',
      entityId: id,
      before: { kind: row.kind, label: row.label, target: row.target },
    });
  });
  return null;
}

export const isRuleOpen = (code: keyof typeof ALERT_RULES, snapshot: EntitlementSnapshot) =>
  isOpen(ALERT_RULES[code].gate, snapshot);
