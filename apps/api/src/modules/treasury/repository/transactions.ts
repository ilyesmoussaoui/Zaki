import { treasuryTransactionPayload, type TreasuryTransactionRecord } from '@zaki/fiscal-engine';
import { z } from 'zod';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import type { ChainRecord } from '../../audit-isca/index.js';
import { isoDate, money } from './convert.js';

const recorded = {
  account: { select: { id: true, code: true, kind: true } },
  chain: { select: { node: { select: { kind: true } } } },
  payment: true,
  instrument: true,
  ruleset: { select: { code: true, version: true, contentSha256: true } },
} satisfies Prisma.TreasuryTransactionInclude;
type Recorded = Prisma.TreasuryTransactionGetPayload<{ include: typeof recorded }>;

const settles = z.array(
  z.object({ entryId: z.string(), reference: z.string().nullable(), amount: z.string() }),
);
/** The row before it has a place in the chain. */
type Movement = Omit<
  Recorded,
  'account' | 'chain' | 'chainId' | 'sequenceNo' | 'prevHash' | 'recordHash' | 'createdAt'
> & { readonly account: { readonly id: string; readonly code: string } };

export function transactionRecord(
  row: Movement,
  /** False for a check that a van put in the portfolio: it cannot know that balance. */
  knowsBalance = true,
): TreasuryTransactionRecord {
  const { payment: p, instrument: i, ruleset } = row;
  return {
    id: row.id,
    tenantId: row.tenantId,
    dossierId: row.dossierId,
    account: { id: row.account.id, code: row.account.code },
    kind: row.kind,
    direction: row.direction,
    method: row.mode,
    amount: money(row.amount),
    balanceAfter: knowsBalance ? money(row.balanceAfter) : null,
    transactionDate: isoDate(row.transactionDate),
    occurredAt: row.occurredAt.toISOString(),
    reference: row.reference,
    label: row.label,
    payment: p && {
      id: p.id,
      number: p.number ?? '',
      date: isoDate(p.paymentDate),
      partnerId: p.partnerId,
      expenseId: p.expenseId,
      groupId: p.groupId,
      refundOfId: p.refundOfId,
      amount: money(p.amount),
      stampBase: money(p.stampBase),
      stampTranches: p.stampTranches,
      stampRate: money(p.stampRate),
      stampDutyBeforeCap: money(p.stampDutyBeforeCap),
      stampDuty: money(p.stampDuty),
      stampCredit: money(p.stampCredit),
      cashLimitReason: p.cashThresholdReason,
    },
    allocations: settles.parse(row.settles),
    instrument: i && {
      id: i.id,
      kind: i.kind,
      number: i.number,
      bankName: i.bankName,
      dueDate: isoDate(i.dueDate),
    },
    stampDuty: money(row.stampDuty),
    transferGroupId: row.transferGroupId,
    reversesId: row.reversesId,
    ruleset: ruleset && { ...ruleset, contentSha256: ruleset.contentSha256 ?? '' },
    userId: row.createdById,
  };
}

type Payload = ChainRecord['payload'];
export const transactionPayload = (record: TreasuryTransactionRecord): Payload =>
  treasuryTransactionPayload(record) as Payload;

/** Used by the verifier: what the stored rows hash to today. */
export async function transactionPayloads(
  tx: TenantTx,
  ids: readonly string[],
): Promise<Map<string, Payload>> {
  const rows = await tx.treasuryTransaction.findMany({
    where: { id: { in: [...ids] } },
    include: recorded,
  });
  return new Map(
    rows.map((row) => {
      const byVan = row.chain?.node.kind === 'VAN_DEVICE';
      const knowsBalance = !byVan || row.account.kind !== 'CHECK_PORTFOLIO';
      return [row.id, transactionPayload(transactionRecord(row, knowsBalance))];
    }),
  );
}
