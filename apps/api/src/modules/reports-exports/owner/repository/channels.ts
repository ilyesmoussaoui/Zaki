import type { Prisma, TenantTx } from '../../../../platform/database/index.js';
import type { Problem } from '../channels/channel.js';

const stored = {
  user: { select: { id: true, fullName: true, locale: true, status: true } },
} satisfies Prisma.AlertChannelInclude;
export type ChannelRow = Prisma.AlertChannelGetPayload<{ include: typeof stored }>;

export interface ChannelState {
  readonly lastSentAt: Date | null;
  readonly problem: Problem | null;
}

export const findChannels = (tx: TenantTx): Promise<ChannelRow[]> =>
  tx.alertChannel.findMany({
    where: { isActive: true },
    include: stored,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });

export const findChannel = (tx: TenantTx, id: string): Promise<ChannelRow | null> =>
  tx.alertChannel.findFirst({ where: { id, isActive: true }, include: stored });

const PROBLEMS = ['REFUSED', 'UNREACHABLE', 'BLOCKED'] as const;

/** From the latest message that was tried. */
export async function stateOf(tx: TenantTx, channelId: string): Promise<ChannelState> {
  const [sent, tried] = [
    await tx.alertDelivery.findFirst({
      where: { channelId, status: 'SENT' },
      orderBy: { sentAt: 'desc' },
      select: { sentAt: true },
    }),
    await tx.alertDelivery.findFirst({
      where: { channelId, attempts: { gt: 0 } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      select: { status: true, lastError: true },
    }),
  ];
  const problem =
    tried && tried.status !== 'SENT'
      ? (PROBLEMS.find((name) => tried.lastError?.startsWith(`${name}:`)) ?? null)
      : null;
  return { lastSentAt: sent?.sentAt ?? null, problem };
}

export async function insertChannel(
  tx: TenantTx,
  data: Omit<Prisma.AlertChannelUncheckedCreateInput, 'id'>,
): Promise<ChannelRow> {
  return tx.alertChannel.create({ data, include: stored });
}

/** The row stays, because past messages name it. */
export async function removeChannel(tx: TenantTx, id: string, now: Date): Promise<boolean> {
  const { count } = await tx.alertChannel.updateMany({
    where: { id, isActive: true },
    data: { isActive: false, linkCodeHash: null, updatedAt: now },
  });
  await tx.alertRuleChannel.deleteMany({ where: { channelId: id } });
  await tx.alertDelivery.updateMany({
    where: { channelId: id, status: 'PENDING' },
    data: { status: 'FAILED', lastError: 'REMOVED' },
  });
  return count > 0;
}
