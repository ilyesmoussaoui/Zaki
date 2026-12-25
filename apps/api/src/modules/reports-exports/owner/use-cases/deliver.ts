import {
  ALERT_RULES,
  withoutCosts,
  type AlertFacts,
  type EntitlementSnapshot,
} from '@zaki/contracts';
import { alertText } from '@zaki/i18n';
import type { TenantTx } from '../../../../platform/database/index.js';
import { retryDelayMs } from '../../../../platform/outbox/index.js';
import { currentAccess } from '../../../auth-rbac/index.js';
import { NotDelivered } from '../channels/channel.js';
import type { OwnerDeps } from '../ports.js';
import { factsOf } from '../repository/alerts.js';
import type { ChannelRow } from '../repository/channels.js';
import { isKindOpen, isRuleOpen, languageOf, sendTo } from './channels.js';

const CUSTOMERS = 20;
const BATCH = 10;
/** Longer than any attempt. A worker that dies gives its messages back after this. */
const LEASE_MS = 2 * 60_000;
/** An alert of two days ago is history: the screen still has it. */
const GIVE_UP_AFTER_MS = 48 * 3_600_000;

interface Due {
  readonly id: string;
  readonly attempts: number;
  readonly event: {
    readonly id: string;
    readonly createdAt: Date;
    /** What the person may read today. Null when nothing is left. */
    readonly facts: AlertFacts | null;
    readonly company: string;
  };
  readonly channel: ChannelRow;
}

/**
 * Rights are read again for every message: someone who left a company, or may no longer see
 * costs, must stop receiving them on a phone that was joined before.
 */
async function readableBy(
  tx: TenantTx,
  userId: string | null,
  dossierId: string | null,
  payload: unknown,
): Promise<AlertFacts | null> {
  const facts = factsOf(payload);
  if (!facts || userId === null) return null;
  const access = await currentAccess(tx, userId);
  if (!access.can('owner.alert.read', dossierId)) return null;
  return access.can('inventory.cost.read', dossierId) ? facts : withoutCosts(facts);
}

/** Takes messages for a while. Others skip them, and nothing is sent inside a transaction. */
function claim(deps: OwnerDeps, tenantId: string, now: Date): Promise<Due[]> {
  return deps.db.withTenant({ tenantId }, async (tx) => {
    const ids = await tx.$queryRaw<{ id: string }[]>`
      SELECT id FROM alert_deliveries
       WHERE tenant_id = ${tenantId}::uuid AND status = 'PENDING' AND due_at <= ${now}
       ORDER BY due_at, id LIMIT ${BATCH} FOR UPDATE SKIP LOCKED`;
    if (ids.length === 0) return [];
    const where = { id: { in: ids.map((row) => row.id) } };
    await tx.alertDelivery.updateMany({
      where,
      data: { attempts: { increment: 1 }, dueAt: new Date(now.getTime() + LEASE_MS) },
    });
    const rows = await tx.alertDelivery.findMany({
      where,
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      include: {
        event: { include: { scopeDossier: { select: { legalName: true } } } },
        channel: {
          include: { user: { select: { id: true, fullName: true, locale: true, status: true } } },
        },
      },
    });
    const due: Due[] = [];
    for (const { id, attempts, channel, event } of rows) {
      due.push({
        ...{ id, attempts, channel },
        event: {
          id: event.id,
          createdAt: event.createdAt,
          facts: await readableBy(tx, channel.userId, event.scopeDossierId, event.payload),
          company: event.scopeDossier?.legalName ?? '',
        },
      });
    }
    return due;
  });
}

type Outcome =
  | { readonly status: 'SENT' }
  | { readonly status: 'FAILED'; readonly reason: string }
  | { readonly status: 'PENDING'; readonly reason: string; readonly dueAt: Date };

async function attempt(
  deps: OwnerDeps,
  due: Due,
  entitlements: EntitlementSnapshot,
  now: Date,
): Promise<Outcome> {
  const { channel, event } = due;
  const { facts } = event;
  // A module that is off sends nothing, and what waited is not sent when it comes back.
  const isWanted =
    facts !== null &&
    channel.isActive &&
    isKindOpen(channel.kind, entitlements) &&
    isRuleOpen(facts.code, entitlements);
  if (!isWanted) return { status: 'FAILED', reason: 'CLOSED' };
  const locale = languageOf(channel.user?.locale);
  try {
    await sendTo(deps, channel, {
      id: due.id,
      company: event.company,
      locale,
      text: alertText(facts, locale),
      alert: {
        code: facts.code,
        severity: ALERT_RULES[facts.code].severity,
        at: event.createdAt.toISOString(),
        data: facts.data,
      },
    });
    return { status: 'SENT' };
  } catch (error) {
    if (!(error instanceof NotDelivered)) throw error;
    const reason = `${error.problem}: ${error.message}`.slice(0, 500);
    const dueAt = new Date(now.getTime() + retryDelayMs(due.attempts));
    if (error.isFinal || dueAt.getTime() - event.createdAt.getTime() > GIVE_UP_AFTER_MS) {
      return { status: 'FAILED', reason };
    }
    return { status: 'PENDING', reason, dueAt };
  }
}

async function deliverFor(deps: OwnerDeps, tenantId: string): Promise<void> {
  const now = deps.clock();
  const entitlements = await deps.snapshots.current(tenantId, now);
  const batch = await claim(deps, tenantId, now);
  // Together: a server that hangs does not hold back the owner's phone.
  await Promise.all(
    batch.map(async (due) => {
      const outcome = await attempt(deps, due, entitlements, now);
      await deps.db.withTenant({ tenantId }, (tx) =>
        // Still pending: a channel removed in the meantime stays removed.
        tx.alertDelivery.updateMany({
          where: { id: due.id, status: 'PENDING' },
          data: {
            status: outcome.status,
            ...(outcome.status === 'SENT'
              ? { sentAt: deps.clock(), lastError: null }
              : { lastError: outcome.reason }),
            ...(outcome.status === 'PENDING' ? { dueAt: outcome.dueAt } : {}),
          },
        }),
      );
    }),
  );
}

/** One pass over the customers with something to send. */
export async function deliver(deps: OwnerDeps): Promise<void> {
  const tenants = await deps.db.tenantsWithDueAlerts(deps.clock(), CUSTOMERS);
  await Promise.all(
    tenants.map((tenantId) =>
      deliverFor(deps, tenantId).catch((err: unknown) =>
        deps.log.error({ err, tenantId }, 'Alerts of a customer were not sent'),
      ),
    ),
  );
}
