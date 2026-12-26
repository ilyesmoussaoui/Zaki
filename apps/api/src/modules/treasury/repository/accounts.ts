import type { api } from '@zaki/contracts';
import { ZERO, toAmount, type Decimal } from '@zaki/fiscal-engine';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import { notFound } from '../failures.js';
import { dec, isoDate, newId } from './convert.js';

type Company = { readonly tenantId: string; readonly dossierId: string };
export type AccountRow = Prisma.TreasuryAccountGetPayload<object>;

export const isCashbox = (account: { readonly kind: string }): boolean =>
  account.kind === 'CASHBOX' || account.kind === 'VAN_CASHBOX';

export async function getAccount(tx: TenantTx, c: Company, id: string): Promise<AccountRow> {
  const row = await tx.treasuryAccount.findFirst({ where: { id, dossierId: c.dossierId } });
  if (!row) throw notFound();
  return row;
}

export interface AccountPosition {
  readonly balance: Decimal;
  readonly lastClosedOn: string | null;
  /** Oldest day with movements that no closing covers. Cashboxes only. */
  readonly oldestOpenDay: string | null;
}

async function balanceOf(
  tx: TenantTx,
  account: Pick<AccountRow, 'id' | 'kind' | 'dossierId'>,
): Promise<Decimal> {
  const where = { accountId: account.id, dossierId: account.dossierId };
  if (account.kind === 'VAN_CASHBOX' || account.kind === 'CHECK_PORTFOLIO') {
    // Vans write here from their own chains, hours later, so no row is surely the last one.
    const sums = await tx.treasuryTransaction.groupBy({
      by: ['direction'],
      where,
      _sum: { amount: true },
    });
    return sums.reduce((total, { direction, _sum }) => {
      const amount = _sum.amount ? dec(_sum.amount) : ZERO;
      return direction === 'IN' ? total.plus(amount) : total.minus(amount);
    }, ZERO);
  }
  // Only the company's own chain writes here, so its order is the true one.
  const last = await tx.treasuryTransaction.findFirst({
    where,
    orderBy: { sequenceNo: 'desc' },
    select: { balanceAfter: true },
  });
  return last ? dec(last.balanceAfter) : ZERO;
}

export async function positionOf(
  tx: TenantTx,
  account: Pick<AccountRow, 'id' | 'kind' | 'dossierId'>,
): Promise<AccountPosition> {
  const where = { accountId: account.id, dossierId: account.dossierId };
  const balance = await balanceOf(tx, account);
  if (!isCashbox(account)) return { balance, lastClosedOn: null, oldestOpenDay: null };
  const closing = await tx.dailyClosing.findFirst({
    where,
    orderBy: { zNumber: 'desc' },
    select: { businessDate: true },
  });
  const open = await tx.treasuryTransaction.findFirst({
    where: { ...where, closingId: null },
    orderBy: { transactionDate: 'asc' },
    select: { transactionDate: true },
  });
  // The office empties a van after its closing. That movement alone leaves nothing to count.
  const isEmptyVan = account.kind === 'VAN_CASHBOX' && balance.isZero();
  return {
    balance,
    lastClosedOn: closing && isoDate(closing.businessDate),
    oldestOpenDay: open && !isEmptyVan ? isoDate(open.transactionDate) : null,
  };
}

export function presentAccount(
  row: AccountRow,
  position: AccountPosition,
  today: string,
): api.TreasuryAccount {
  const { oldestOpenDay } = position;
  return {
    id: row.id,
    code: row.code,
    name: row.name,
    nameAr: row.nameAr,
    kind: row.kind,
    establishmentId: row.establishmentId,
    responsibleId: row.responsibleId,
    bankName: row.bankName,
    agency: row.agency,
    rib: row.rib,
    iban: row.iban,
    allowNegative: row.allowNegative,
    archived: row.archivedAt !== null,
    version: row.version,
    balance: toAmount(position.balance),
    lastClosedOn: position.lastClosedOn,
    overdueClosing: oldestOpenDay !== null && oldestOpenDay < today ? oldestOpenDay : null,
  };
}

/** The place where received checks wait. Created with the first one. */
export async function portfolioAccount(tx: TenantTx, c: Company): Promise<AccountRow> {
  const where = { dossierId: c.dossierId, kind: 'CHECK_PORTFOLIO' as const };
  // The caller holds the company's chain, so nobody else can create it at the same time.
  const found = await tx.treasuryAccount.findFirst({ where });
  return (
    found ??
    tx.treasuryAccount.create({
      data: {
        id: await newId(tx),
        tenantId: c.tenantId,
        dossierId: c.dossierId,
        code: 'PORTEFEUILLE',
        name: 'Chèques et effets en portefeuille',
        nameAr: 'الشيكات والسفاتج في المحفظة',
        kind: 'CHECK_PORTFOLIO',
        currencyCode: 'DZD',
      },
    })
  );
}
