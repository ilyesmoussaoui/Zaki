import { treasuryTransactionPayload, type TreasuryTransactionRecord } from '@zaki/fiscal-engine';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import type { ChainRecord } from '../../audit-isca/index.js';
import type { PaymentEntry } from '../../partners/index.js';
import { isoDate, money } from './convert.js';

/** Kinds whose matches were written together with the movement itself. */
const SETTLING = new Set([
  'CUSTOMER_RECEIPT',
  'CUSTOMER_REFUND',
  'SUPPLIER_PAYMENT',
  'SUPPLIER_REFUND',
]);

const recorded = {
  account: { select: { id: true, code: true, kind: true } },
  chain: { select: { node: { select: { kind: true } } } },
  payment: true,
  instrument: true,
  ruleset: { select: { code: true, version: true, contentSha256: true } },
} satisfies Prisma.TreasuryTransactionInclude;
type Recorded = Prisma.TreasuryTransactionGetPayload<{ include: typeof recorded }>;

/** `matchesOf` gives the matches of a payment. Later ones do not belong to the movement. */
export function transactionRecord(
  row: Omit<
    Recorded,
    'account' | 'chain' | 'chainId' | 'sequenceNo' | 'prevHash' | 'recordHash' | 'createdAt'
  > & {
    readonly account: { readonly id: string; readonly code: string; readonly kind: string };
  },
  entries: readonly PaymentEntry[],
  /**
   * Written by a van, which knows neither the ledger entries nor the balance of the portfolio.
   */
  onTheRoad = false,
): TreasuryTransactionRecord {
  const at = row.occurredAt.getTime();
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
    balanceAfter:
      onTheRoad && row.account.kind === 'CHECK_PORTFOLIO' ? null : money(row.balanceAfter),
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
    allocations:
      SETTLING.has(row.kind) && !onTheRoad
        ? entries
            .filter((e) => e.paymentId === row.paymentId)
            .flatMap((e) => e.matches)
            .filter((m) => m.at.getTime() === at)
            .map((m) => ({
              entryId: m.counterpartEntryId,
              reference: m.reference,
              amount: m.amount,
            }))
        : [],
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
  entriesOf: (
    company: { tenantId: string; dossierId: string },
    paymentIds: string[],
  ) => Promise<readonly PaymentEntry[]>,
): Promise<Map<string, Payload>> {
  const rows = await tx.treasuryTransaction.findMany({
    where: { id: { in: [...ids] } },
    include: recorded,
  });
  const result = new Map<string, Payload>();
  for (const dossierId of new Set(rows.map((r) => r.dossierId))) {
    const mine = rows.filter((r) => r.dossierId === dossierId);
    const paymentIds = [...new Set(mine.flatMap((r) => (r.paymentId ? [r.paymentId] : [])))];
    const tenantId = mine[0]?.tenantId ?? '';
    const entries = paymentIds.length ? await entriesOf({ tenantId, dossierId }, paymentIds) : [];
    for (const row of mine) {
      const onTheRoad = row.chain?.node.kind === 'VAN_DEVICE';
      result.set(row.id, transactionPayload(transactionRecord(row, entries, onTheRoad)));
    }
  }
  return result;
}
