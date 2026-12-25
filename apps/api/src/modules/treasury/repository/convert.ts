import type { api } from '@zaki/contracts';
import { D, toAmount, type Decimal } from '@zaki/fiscal-engine';
import { Prisma, type $Enums, type TenantTx } from '../../../platform/database/index.js';

/** Prisma brings its own Decimal class. The engine only trusts its own. */
export const dec = (value: Prisma.Decimal): Decimal => D(value.toFixed());
export const money = (value: Prisma.Decimal): string => toAmount(value.toFixed());
export const toDbDate = (date: string): Date => new Date(`${date}T00:00:00.000Z`);
export const isoDate = (date: Date): string => date.toISOString().slice(0, 10);

/** Rows that enter the hash chain need their id before they are inserted. */
export async function newId(tx: TenantTx): Promise<string> {
  const [row] = await tx.$queryRaw<{ id: string }[]>`SELECT uuidv7()::text AS id`;
  if (!row) throw new Error('uuidv7() returned nothing');
  return row.id;
}

export const byDate = (from: string | undefined, to: string | undefined) =>
  from || to
    ? { ...(from ? { gte: toDbDate(from) } : {}), ...(to ? { lte: toDbDate(to) } : {}) }
    : undefined;

/** Reads one row more than a page, to know whether another page follows. */
export function page<T>(rows: readonly T[], limit: number, cursorOf: (row: T) => string) {
  const items = rows.slice(0, limit);
  const last = items.at(-1);
  return { items, nextCursor: rows.length > limit && last ? cursorOf(last) : null };
}

/** Exactly 4 decimals: refuses to lose digits instead of rounding them. */
export const toDb = (value: Decimal): Prisma.Decimal => new Prisma.Decimal(toAmount(value));

/** The database type is shared with invoices, which may also be on credit or mixed. */
export function moneyMode(mode: $Enums.PaymentMode): api.PaymentMethod {
  if (mode === 'ON_CREDIT' || mode === 'MIXED') throw new Error(`${mode} moves no money`);
  return mode;
}
