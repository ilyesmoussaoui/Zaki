import { isOpen, type api } from '@zaki/contracts';
import type { $Enums, Prisma, TenantTx } from '../../../../platform/database/index.js';
import { AppError, type DossierContext } from '../../../../platform/kernel/index.js';
import {
  D,
  dateColumn,
  invalidField,
  round2,
  text4,
  ZERO,
  type Exact,
} from '../../../catalog-colisage/index.js';
import type { DepositDocument, DepositRequest, PackagingDeposits } from '../../contract.js';
import { addToBalances, readHeld } from './balances.js';

const isOn = (at: DossierContext) => isOpen({ module: 'packaging_deposits' }, at.entitlements);
const ownerOf = ({ kind, documentId }: Pick<DepositDocument, 'kind' | 'documentId'>) =>
  kind === 'SALE' ? { salesDocumentId: documentId } : { purchaseDocumentId: documentId };

/** What each case does to the balance, seen from us. */
const FLOWS = {
  SALE: {
    CHARGE: { flow: 'OUT_TO_PARTNER', sign: '1' },
    CREDIT: { flow: 'RETURNED_BY_PARTNER', sign: '-1' },
  },
  PURCHASE: {
    CHARGE: { flow: 'IN_FROM_PARTNER', sign: '-1' },
    CREDIT: { flow: 'RETURNED_TO_PARTNER', sign: '1' },
  },
} as const satisfies Record<
  DepositDocument['kind'],
  Record<DepositDocument['direction'], { flow: $Enums.PackagingFlow; sign: string }>
>;

const withPackaging = { returnable: true } satisfies Prisma.DocumentDepositInclude;
const present = (
  row: Prisma.DocumentDepositGetPayload<{ include: typeof withPackaging }>,
): api.DocumentDeposit => ({
  returnableId: row.returnableId,
  code: row.returnable.code,
  nameFr: row.returnable.nameFr,
  nameAr: row.returnable.nameAr,
  quantity: row.quantity.toFixed(4),
  unitDeposit: row.unitDeposit.toFixed(4),
  amount: row.amount.toFixed(4),
});

export const packagingDeposits: PackagingDeposits = {
  async prepare(tx, at, request) {
    await tx.documentDeposit.deleteMany({ where: ownerOf(request) });
    // Nothing was typed, or nobody could type it: goods without returnable packaging.
    if (!isOn(at)) return { total: text4(ZERO), items: [] };
    const wanted = request.chosen
      ? await typed(tx, request.chosen)
      : await calledFor(tx, at, request);
    const rates = await unitDeposits(tx, request, [...wanted.keys()]);
    if (request.direction === 'CREDIT') await capAtHeld(tx, at, request, wanted);
    let total = ZERO;
    const rows = [...wanted].flatMap(([returnableId, { quantity, unitDeposit }], index) => {
      if (!quantity.gt(0)) return [];
      const unit = unitDeposit ?? rates.get(returnableId) ?? ZERO;
      const amount = round2(quantity.mul(unit));
      total = total.plus(amount);
      return [
        {
          ...ownerOf(request),
          tenantId: at.tenantId,
          dossierId: at.dossierId,
          lineNo: index + 1,
          returnableId,
          quantity: text4(quantity),
          unitDeposit: text4(unit),
          amount: text4(amount),
          createdAt: at.now,
        },
      ];
    });
    await tx.documentDeposit.createMany({ data: rows });
    const items = (await packagingDeposits.read(tx, [request.documentId])).get(request.documentId);
    return { total: text4(total), items: items ?? [] };
  },

  async estimate(tx, at, lines) {
    if (!isOn(at)) return text4(ZERO);
    const wanted = await calledFor(tx, at, { lines });
    const rates = await unitDeposits(tx, { kind: 'SALE' }, [...wanted.keys()]);
    let total = ZERO;
    for (const [returnableId, { quantity }] of wanted) {
      total = total.plus(round2(quantity.mul(rates.get(returnableId) ?? ZERO)));
    }
    return text4(total);
  },

  async move(tx, v, document) {
    if (!isOn(v)) return;
    const rows = await tx.documentDeposit.findMany({
      where: ownerOf(document),
      orderBy: { lineNo: 'asc' },
    });
    const { flow, sign } = FLOWS[document.kind][document.direction];
    const moved =
      document.direction === 'CHARGE' ? await alreadyMoved(tx, document) : new Map<string, Exact>();
    const movements = rows.flatMap((row) => {
      const quantity = D(row.quantity).minus(moved.get(row.returnableId) ?? ZERO);
      if (!quantity.gt(0)) return [];
      const unit = D(row.unitDeposit);
      return [
        {
          returnableId: row.returnableId,
          quantity: quantity.mul(sign),
          unitDeposit: unit,
          amount: round2(quantity.mul(unit)).mul(sign),
        },
      ];
    });
    if (movements.length === 0) return;
    await tx.packagingDepositMovement.createMany({
      data: movements.map((movement) => ({
        ...ownerOf(document),
        tenantId: v.tenantId,
        dossierId: v.dossierId,
        partnerId: document.partnerId,
        returnableId: movement.returnableId,
        flow,
        quantity: text4(movement.quantity),
        unitDeposit: text4(movement.unitDeposit),
        amount: text4(movement.amount),
        occurredOn: dateColumn(v.fiscalDate),
        createdById: v.userId,
        createdAt: v.now,
      })),
    });
    await addToBalances(tx, v, document.partnerId, movements);
  },

  async read(tx, documentIds) {
    const ids = { in: [...documentIds] };
    const rows = await tx.documentDeposit.findMany({
      where: { OR: [{ salesDocumentId: ids }, { purchaseDocumentId: ids }] },
      include: withPackaging,
      orderBy: { lineNo: 'asc' },
    });
    const found = new Map<string, api.DocumentDeposit[]>();
    for (const row of rows) {
      const id = row.salesDocumentId ?? row.purchaseDocumentId ?? '';
      found.set(id, [...(found.get(id) ?? []), present(row)]);
    }
    return found;
  },
};

type Wanted = Map<string, { quantity: Exact; unitDeposit?: Exact | undefined }>;

async function typed(tx: TenantTx, chosen: NonNullable<DepositRequest['chosen']>): Promise<Wanted> {
  const known = await tx.returnablePackaging.findMany({
    where: { id: { in: chosen.map((item) => item.returnableId) } },
    select: { id: true },
  });
  const open = new Set(known.map((row) => row.id));
  return new Map(
    chosen.map(({ returnableId, quantity, unitDeposit }, index) => {
      // Taken out once used, so the same packaging twice is refused as well.
      if (!open.delete(returnableId)) {
        throw invalidField(`packagingDeposits.${index}.returnableId`, 'unknown');
      }
      return [
        returnableId,
        {
          quantity: D(quantity),
          unitDeposit: unitDeposit === undefined ? undefined : D(unitDeposit),
        },
      ];
    }),
  );
}

/** What the packagings of the lines call for. Half a carton still leaves in a whole crate. */
async function calledFor(
  tx: TenantTx,
  at: DossierContext,
  { lines }: Pick<DepositRequest, 'lines'>,
): Promise<Wanted> {
  const rules = await tx.productReturnable.findMany({
    where: {
      tenantId: at.tenantId,
      productPackagingId: { in: lines.flatMap((line) => line.packagingId ?? []) },
      returnable: { archivedAt: null },
    },
    orderBy: { returnableId: 'asc' },
  });
  const wanted: Wanted = new Map();
  for (const line of lines) {
    for (const rule of rules) {
      if (rule.productPackagingId !== line.packagingId) continue;
      const quantity = D(line.packagingQuantity).mul(D(rule.quantity)).ceil();
      const sum = wanted.get(rule.returnableId)?.quantity ?? ZERO;
      wanted.set(rule.returnableId, { quantity: sum.plus(quantity) });
    }
  }
  return wanted;
}

/** The deposit of the documents before this one, else the current one. */
async function unitDeposits(
  tx: TenantTx,
  { kind, sourceDocumentIds }: Pick<DepositRequest, 'kind' | 'sourceDocumentIds'>,
  returnableIds: string[],
): Promise<Map<string, Exact>> {
  const current = await tx.returnablePackaging.findMany({ where: { id: { in: returnableIds } } });
  const rates = new Map(current.map((row) => [row.id, D(row.depositAmount)]));
  if (!sourceDocumentIds?.length) return rates;
  const ids = { in: [...sourceDocumentIds] };
  const before = await tx.documentDeposit.findMany({
    where: {
      returnableId: { in: returnableIds },
      ...(kind === 'SALE' ? { salesDocumentId: ids } : { purchaseDocumentId: ids }),
    },
  });
  const sums = new Map<string, { quantity: Exact; amount: Exact }>();
  for (const row of before) {
    const sum = sums.get(row.returnableId) ?? { quantity: ZERO, amount: ZERO };
    sums.set(row.returnableId, {
      quantity: sum.quantity.plus(D(row.quantity)),
      amount: sum.amount.plus(D(row.amount)),
    });
  }
  // Several deliveries may have had different deposits. Their average bills the same total.
  for (const [id, { quantity, amount }] of sums) rates.set(id, amount.div(quantity));
  return rates;
}

/**
 * An avoir cannot take back crates that already came home on their own: the client was credited for
 * them then. What the user typed is refused, what was calculated is lowered.
 */
async function capAtHeld(
  tx: TenantTx,
  at: DossierContext,
  request: DepositRequest,
  wanted: Wanted,
): Promise<void> {
  const held = await readHeld(tx, at, request.partnerId);
  for (const [returnableId, item] of wanted) {
    const balance = held.get(returnableId);
    const signed = (balance?.quantity ?? ZERO).mul(request.kind === 'SALE' ? '1' : '-1');
    const most = signed.gt(0) ? signed : ZERO;
    if (item.quantity.lte(most)) continue;
    if (request.chosen) {
      const { nameFr } = await tx.returnablePackaging.findFirstOrThrow({
        where: { id: returnableId },
      });
      throw new AppError('inventory.deposit_exceeds_balance', {
        params: { returnable: nameFr, held: text4(most) },
      });
    }
    wanted.set(returnableId, { ...item, quantity: most });
  }
}

async function alreadyMoved(
  tx: TenantTx,
  { kind, sourceDocumentIds }: DepositDocument,
): Promise<Map<string, Exact>> {
  if (!sourceDocumentIds?.length) return new Map();
  const ids = { in: [...sourceDocumentIds] };
  const rows = await tx.packagingDepositMovement.groupBy({
    by: ['returnableId'],
    where: kind === 'SALE' ? { salesDocumentId: ids } : { purchaseDocumentId: ids },
    _sum: { quantity: true },
  });
  return new Map(rows.map((row) => [row.returnableId, D(row._sum.quantity ?? '0').abs()]));
}
