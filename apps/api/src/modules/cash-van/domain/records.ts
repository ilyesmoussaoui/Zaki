import type { ChainLink, VanRecordType } from '@zaki/contracts';
import {
  canonicalize,
  dailyClosingPayload,
  salesDocumentPayload,
  stockOperationPayload,
  treasuryTransactionPayload,
  type CanonicalValue,
} from '@zaki/fiscal-engine';
import type { Fact } from './facts.js';

export interface Said {
  readonly type: VanRecordType;
  readonly id: string;
  readonly number: string | null;
  readonly dossierId: string;
  readonly tenantId: string;
  readonly userId: string | null;
  readonly content: CanonicalValue;
}

type StockFact = Extract<Fact, { readonly type: 'van.return.v1' }>['data']['stock'];
type MoneyFact = Extract<Fact, { readonly type: 'van.expense.v1' }>['data']['transaction'];
type ClosingFact = Extract<Fact, { readonly type: 'van.day_closed.v1' }>['data']['closing'];

const owner = (r: { id: string; tenantId: string; dossierId: string }) => ({
  id: r.id,
  tenantId: r.tenantId,
  dossierId: r.dossierId,
});
const stock = (r: StockFact): Said => ({
  ...owner(r),
  type: 'stock_operation',
  number: r.number,
  userId: r.userId,
  content: stockOperationPayload(r),
});
const money = (r: MoneyFact): Said => ({
  ...owner(r),
  type: 'treasury_transaction',
  number: r.payment?.number ?? null,
  userId: r.userId,
  content: treasuryTransactionPayload(r),
});
const closing = (r: ClosingFact): Said => ({
  ...owner(r),
  type: 'daily_closing',
  number: r.zNumber,
  userId: r.closedById,
  content: dailyClosingPayload(r),
});

/** The legal records an action must have left behind, in the order they were chained. */
export function recordsOf({ type, data }: Fact): Said[] {
  switch (type) {
    case 'van.sale.v1': {
      const { document } = data;
      return [
        {
          ...owner(document),
          type: 'sales_document',
          number: document.number,
          userId: document.validatedById,
          content: salesDocumentPayload(document),
        },
        stock(data.stock),
        ...(data.receipt ? [money(data.receipt.transaction)] : []),
      ];
    }
    case 'van.collection.v1':
      return [money(data.receipt.transaction)];
    case 'van.return.v1':
      return [stock(data.stock)];
    case 'van.expense.v1':
      return [money(data.transaction)];
    case 'van.day_closed.v1':
      return [...(data.difference ? [money(data.difference)] : []), closing(data.closing)];
    case 'van.tour_closed.v1':
      return [
        stock(data.stock),
        ...(data.difference ? [money(data.difference)] : []),
        closing(data.closing),
      ];
    case 'van.tour_started.v1':
    case 'van.visit.v1':
      return [];
  }
}

/** True when every hashed text says exactly what the readable payload says. */
export const recordsMatch = (
  said: readonly Said[],
  links: readonly ChainLink[],
  createdAt: string,
): boolean =>
  said.length === links.length &&
  said.every((record, index) => {
    const link = links[index];
    return (
      link?.recordType === record.type &&
      link.recordId === record.id &&
      link.documentNumber === record.number &&
      link.occurredAt === createdAt &&
      link.canonicalText === canonicalize(record.content)
    );
  });

/** The counter inside `REC-V03-2027-000012`. */
export const numberValueOf = (number: string): bigint => {
  const digits = /(\d+)$/.exec(number)?.[1];
  if (digits === undefined) throw new Error(`${number} has no counter`);
  return BigInt(digits);
};
