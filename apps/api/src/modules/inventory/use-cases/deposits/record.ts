import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type $Enums, type TenantTx } from '../../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type TenantContext,
  type ValidationScope,
} from '../../../../platform/kernel/index.js';
import { publishDomainEvent } from '../../../../platform/outbox/index.js';
import {
  D,
  dateColumn,
  invalidField,
  notFound,
  round2,
  text4,
  ZERO,
  type Exact,
} from '../../../catalog-colisage/index.js';
import type { DepositDeps } from '../../ports.js';
import { addToBalances, partnerBalance, readHeld, readMovements, type Held } from './balances.js';

type Input = z.output<typeof api.packagingDeposits.record.body>;
type Side = 'CUSTOMER' | 'SUPPLIER';
interface Change extends Held {
  readonly returnableId: string;
  readonly unitDeposit: Exact;
}

export async function record(
  deps: DepositDeps,
  { partnerId, kind, lines, note }: Input,
  ctx: TenantContext,
  tx: TenantTx,
) {
  const v = await deps.audit.begin(tx, inDossier(ctx));
  const partner = await tx.partner.findFirst({ where: { id: partnerId } });
  if (!partner) throw invalidField('partnerId', 'unknown');
  if ((kind === 'LOSS' || kind === 'ADJUSTMENT') && !note) throw invalidField('note', 'required');
  const known = new Map(
    (
      await tx.returnablePackaging.findMany({
        where: { id: { in: lines.map((line) => line.returnableId) } },
      })
    ).map((row) => [row.id, row]),
  );
  const held = await readHeld(tx, v, partnerId);
  const seen = new Set<string>();
  const changes = lines.map((line, index): Change => {
    const fail = (field: string, code: string) => invalidField(`lines.${index}.${field}`, code);
    const { returnableId } = line;
    const returnable = known.get(returnableId);
    if (!returnable) throw fail('returnableId', 'unknown');
    if (seen.has(returnableId)) throw fail('returnableId', 'repeated');
    seen.add(returnableId);
    const quantity = D(line.quantity);
    if (kind === 'ADJUSTMENT') {
      const unitDeposit = D(line.unitDeposit ?? returnable.depositAmount);
      return { returnableId, quantity, unitDeposit, amount: round2(quantity.mul(unitDeposit)) };
    }
    if (line.unitDeposit !== undefined) throw fail('unitDeposit', 'not_used');
    if (!quantity.gt(0)) throw fail('quantity', 'not_positive');
    const balance = held.get(returnableId) ?? { quantity: ZERO, amount: ZERO };
    // A client gives back ours, a supplier gets theirs. Either way the balance goes to zero.
    const isOurs = kind === 'CLIENT_RETURN' || (kind === 'LOSS' && balance.quantity.gt(0));
    const most = isOurs ? balance.quantity : balance.quantity.neg();
    if (quantity.gt(most)) {
      throw new AppError('inventory.deposit_exceeds_balance', {
        params: { returnable: returnable.nameFr, held: text4(most.gt(0) ? most : ZERO) },
        fields: [{ path: `lines.${index}.quantity`, code: 'more_than_held' }],
      });
    }
    // At the average of what was charged. The last one takes the rest, so nothing is left over.
    const amount = quantity.eq(most)
      ? balance.amount
      : round2(balance.amount.mul(quantity).div(most));
    const sign = isOurs ? '-1' : '1';
    return {
      returnableId,
      quantity: quantity.mul(sign),
      amount: amount.neg(),
      unitDeposit: amount.abs().div(quantity).toDecimalPlaces(4),
    };
  });

  const total = changes.reduce((sum, change) => sum.plus(change.amount), ZERO);
  const side: Side =
    kind === 'SUPPLIER_RETURN' || (kind === 'LOSS' && total.gt(0)) ? 'SUPPLIER' : 'CUSTOMER';
  const isReturn = kind === 'CLIENT_RETURN' || kind === 'SUPPLIER_RETURN';
  // Packaging that comes home cancels its deposit: the debt falls on the side that carried it.
  const credit = isReturn ? total.abs().neg() : ZERO;
  const entryId = credit.isZero()
    ? null
    : (
        await deps.partners.ledger.post(tx, v, {
          partnerId,
          side,
          kind: 'ADJUSTMENT',
          amount: text4(credit),
          date: v.fiscalDate,
          dueDate: null,
          reference: null,
          label: RETURN_LABEL,
        })
      ).entryId;
  const flow = (
    {
      CLIENT_RETURN: 'RETURNED_BY_PARTNER',
      SUPPLIER_RETURN: 'RETURNED_TO_PARTNER',
      LOSS: 'LOSS_CHARGED',
      ADJUSTMENT: 'ADJUSTMENT',
    } as const
  )[kind];
  await store(tx, v, partnerId, flow, changes, { note: note ?? null, entryId });
  await announce(tx, v, { partner, side, flow, reversedFlow: null, amount: total, credit });
  return answer(tx, ctx, partnerId, changes.length, 'inventory.deposit.recorded', note ?? null);
}
/** Stored in the client's account, whose statement is a legal document in French. */
const RETURN_LABEL = 'Retour d’emballages consignés';

async function store(
  tx: TenantTx,
  v: ValidationScope,
  partnerId: string,
  flow: $Enums.PackagingFlow,
  changes: readonly Change[],
  more: { readonly note: string | null; readonly entryId: string | null; reversesId?: string },
): Promise<void> {
  await tx.packagingDepositMovement.createMany({
    data: changes.map((change) => ({
      tenantId: v.tenantId,
      dossierId: v.dossierId,
      partnerId,
      returnableId: change.returnableId,
      flow,
      quantity: text4(change.quantity),
      unitDeposit: text4(change.unitDeposit),
      amount: text4(change.amount),
      occurredOn: dateColumn(v.fiscalDate),
      ledgerEntryId: more.entryId,
      reversesId: more.reversesId ?? null,
      note: more.note,
      createdById: v.userId,
      createdAt: v.now,
    })),
  });
  await addToBalances(tx, v, partnerId, changes);
}

/** The text of the entry in the journals, which are kept in French. */
const LABELS: Readonly<Record<string, string>> = {
  RETURNED_BY_PARTNER: RETURN_LABEL,
  RETURNED_TO_PARTNER: RETURN_LABEL,
  LOSS_CHARGED: 'Emballages consignés perdus',
  ADJUSTMENT: 'Régularisation d’emballages consignés',
};
const labelOf = (what: { readonly flow: string; readonly reversedFlow: string | null }): string =>
  what.reversedFlow === null
    ? (LABELS[what.flow] ?? RETURN_LABEL)
    : `Annulation : ${LABELS[what.reversedFlow] ?? RETURN_LABEL}`;

const announce = (
  tx: TenantTx,
  v: ValidationScope,
  what: {
    readonly partner: { readonly id: string; readonly legalName: string };
    readonly side: Side;
    readonly flow: string;
    readonly reversedFlow: string | null;
    readonly amount: Exact;
    readonly credit: Exact;
  },
): Promise<void> =>
  publishDomainEvent(tx, {
    tenantId: v.tenantId,
    dossierId: v.dossierId,
    type: 'inventory.deposit.recorded.v1',
    aggregateType: 'partner',
    aggregateId: what.partner.id,
    payload: {
      date: v.fiscalDate,
      number: null,
      label: `${labelOf(what)}, ${what.partner.legalName}`,
      partnerId: what.partner.id,
      partnerName: what.partner.legalName,
      side: what.side,
      flow: what.flow,
      reversedFlow: what.reversedFlow,
      amount: text4(what.amount),
      accountAmount: text4(what.credit),
    },
  });

async function answer(
  tx: TenantTx,
  ctx: TenantContext,
  partnerId: string,
  count: number,
  action: string,
  reason: string | null,
) {
  const { dossierId } = inDossier(ctx);
  // The rows of this call are the newest ones: the company is locked until the commit.
  const movements = await readMovements(tx, { dossierId, partnerId }, count);
  await recordAudit(tx, ctx, {
    action,
    entityType: 'partner',
    entityId: partnerId,
    reason,
    after: movements.map(({ code, flow, quantity, amount }) => ({ code, flow, quantity, amount })),
  });
  return { balance: await partnerBalance(tx, dossierId, partnerId), movements };
}

const BY_HAND: ReadonlySet<string> = new Set([
  'RETURNED_BY_PARTNER',
  'RETURNED_TO_PARTNER',
  'LOSS_CHARGED',
  'ADJUSTMENT',
]);

/** Undoes everything that was recorded together: one credit covers all of its lines. */
export async function reverse(
  deps: DepositDeps,
  id: string,
  reason: string,
  ctx: TenantContext,
  tx: TenantTx,
) {
  const v = await deps.audit.begin(tx, inDossier(ctx));
  const row = await tx.packagingDepositMovement.findFirst({
    where: { id, dossierId: v.dossierId },
    include: { partner: true },
  });
  if (!row) throw notFound();
  if (!BY_HAND.has(row.flow) || row.salesDocumentId || row.purchaseDocumentId) {
    throw new AppError('resource.invalid_state');
  }
  if (await tx.packagingDepositMovement.findFirst({ where: { reversesId: id } })) {
    throw new AppError('inventory.already_reversed');
  }
  const rows = row.ledgerEntryId
    ? await tx.packagingDepositMovement.findMany({
        where: { ledgerEntryId: row.ledgerEntryId },
        orderBy: { id: 'asc' },
      })
    : [row];
  const side: Side =
    row.flow === 'RETURNED_TO_PARTNER' || (row.flow === 'LOSS_CHARGED' && row.amount.gt(0))
      ? 'SUPPLIER'
      : 'CUSTOMER';
  const total = rows.reduce((sum, one) => sum.minus(D(one.amount)), ZERO);
  const entry = row.ledgerEntryId ? { reversesId: row.ledgerEntryId, amount: total.abs() } : null;
  const entryId = entry
    ? (
        await deps.partners.ledger.post(tx, v, {
          partnerId: row.partnerId,
          side,
          kind: 'REVERSAL',
          amount: text4(entry.amount),
          date: v.fiscalDate,
          dueDate: null,
          reference: null,
          label: RETURN_LABEL,
          reversesId: entry.reversesId,
        })
      ).entryId
    : null;
  for (const one of rows) {
    const change = {
      returnableId: one.returnableId,
      quantity: D(one.quantity).neg(),
      amount: D(one.amount).neg(),
      unitDeposit: D(one.unitDeposit),
    };
    await store(tx, v, row.partnerId, 'REVERSAL', [change], {
      note: reason,
      entryId,
      reversesId: one.id,
    });
  }
  await announce(tx, v, {
    partner: row.partner,
    side,
    flow: 'REVERSAL',
    reversedFlow: row.flow,
    amount: total,
    credit: entry?.amount ?? ZERO,
  });
  return answer(tx, ctx, row.partnerId, rows.length, 'inventory.deposit.reversed', reason);
}
