import type { TreasuryAccount } from '@zaki/contracts';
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

export async function positionOf(
  tx: TenantTx,
  account: Pick<AccountRow, 'id' | 'kind' | 'dossierId'>,
): Promise<AccountPosition> {
  const where = { accountId: account.id, dossierId: account.dossierId };
  const last = await tx.treasuryTransaction.findFirst({
    where,
    // The position in the company's chain is the true order. A van's cashbox is written by
    // two chains, one after the other, so there the clock decides.
    orderBy:
      account.kind === 'VAN_CASHBOX'
        ? [{ occurredAt: 'desc' }, { sequenceNo: 'desc' }]
        : { sequenceNo: 'desc' },
    select: { balanceAfter: true },
  });
  const balance = last ? dec(last.balanceAfter) : ZERO;
  if (!isCashbox(account)) return { balance, lastClosedOn: null, oldestOpenDay: null };
  const closing = await tx.dailyClosing.findFirst({
    where,
    orderBy: { businessDate: 'desc' },
    select: { businessDate: true },
  });
  const open = await tx.treasuryTransaction.findFirst({
    where: { ...where, closingId: null },
    orderBy: { transactionDate: 'asc' },
    select: { transactionDate: true },
  });
  return {
    balance,
    lastClosedOn: closing && isoDate(closing.businessDate),
    oldestOpenDay: open && isoDate(open.transactionDate),
  };
}

export function presentAccount(
  row: AccountRow,
  position: AccountPosition,
  today: string,
): TreasuryAccount {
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
