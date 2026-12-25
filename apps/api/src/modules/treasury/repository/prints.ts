import { D, sum, toAmount } from '@zaki/fiscal-engine';
import type { $Enums } from '../../../platform/database/index.js';
import { userNames } from '../../auth-rbac/index.js';
import type { PrintSources } from '../../custom-fields/index.js';
import type { Partners } from '../../partners/index.js';
import { readClosing } from './closings.js';
import { dec, isoDate, money, moneyMode } from './convert.js';

/** The movements that hand a paper to someone. */
const DIRECTIONS: Partial<
  Record<$Enums.TreasuryTransactionKind, 'RECEIVED' | 'REFUNDED' | 'PAID'>
> = {
  CUSTOMER_RECEIPT: 'RECEIVED',
  SUPPLIER_REFUND: 'RECEIVED',
  CUSTOMER_REFUND: 'REFUNDED',
  SUPPLIER_PAYMENT: 'PAID',
  EXPENSE: 'PAID',
};

type Prints = Pick<PrintSources, 'payment' | 'dailyClosing'>;

/** What the paper shows. The company and its logo are added by the printing module. */
export function printSources(partners: Partners): Prints {
  return {
    async payment(tx, ctx, id) {
      const row = await tx.payment.findFirst({
        where: { id, dossierId: ctx.dossierId, status: 'VALIDATED' },
        include: {
          expense: { select: { label: true } },
          treasuryTransactions: { include: { instrument: true } },
        },
      });
      const movement = row?.treasuryTransactions.find((t) => t.kind in DIRECTIONS);
      const direction = movement && DIRECTIONS[movement.kind];
      if (!row || !movement || !direction) return null;
      const partner = row.partnerId ? await partners.identity(tx, row.partnerId) : null;
      const entries = await partners.ledger.paymentEntries(tx, ctx, { paymentIds: [id] });
      const cashiers = await userNames(tx, [row.validatedById]);
      const allocations = entries
        .flatMap((e) => e.matches)
        .filter((m) => !m.released)
        .map((m) => ({
          // An opening balance has no document number.
          number: m.reference ?? '-',
          issueDate: m.counterpartDate,
          amount: m.amount,
        }));
      const unallocated = dec(row.amount).minus(sum(allocations.map((a) => a.amount)));
      const { instrument } = movement;
      return {
        type: 'PAYMENT_RECEIPT',
        direction,
        number: row.number ?? '',
        issueDate: isoDate(row.paymentDate),
        partner: partner && { ...partner, address: partner.address ?? '' },
        label: row.expense?.label ?? null,
        mode: moneyMode(row.mode),
        reference: row.reference,
        bank: instrument?.bankName ?? null,
        dueDate: instrument && isoDate(instrument.dueDate),
        amount: money(row.amount),
        stampDuty: money(row.stampDuty),
        stampCredit: money(row.stampCredit),
        total: toAmount(dec(row.amount).plus(dec(row.stampDuty)).plus(dec(row.stampCredit))),
        allocations,
        // An expense is owed to nobody, so nothing of it waits for an invoice.
        unallocated: toAmount(row.expense ? D('0') : unallocated),
        cashier: cashiers.get(row.validatedById ?? '') ?? null,
        notes: row.notes,
        proof: {
          sequenceNo: String(movement.sequenceNo ?? ''),
          recordHash: movement.recordHash ?? '',
        },
      };
    },

    async dailyClosing(tx, ctx, id) {
      const found = await tx.dailyClosing.count({ where: { id, dossierId: ctx.dossierId } });
      if (found === 0) return null;
      const z = await readClosing(tx, ctx, id);
      const flow = (...kinds: readonly string[]) =>
        z.cash
          .filter((c) => kinds.includes(c.kind))
          .reduce((total, c) => total.plus(c.in).minus(c.out), D('0'));
      const stampDuty = D(z.stampDuty.amount);
      const receipts = flow('CUSTOMER_RECEIPT').minus(stampDuty);
      const refunds = flow('CUSTOMER_REFUND').neg();
      const expenses = flow('EXPENSE').neg();
      const supplierPayments = flow('SUPPLIER_PAYMENT').neg();
      const transfers = flow('INTERNAL_TRANSFER');
      const named = receipts
        .plus(stampDuty)
        .minus(refunds)
        .minus(expenses)
        .minus(supplierPayments)
        .plus(transfers);
      return {
        type: 'Z_CLOSING',
        number: z.zNumber,
        cashbox: z.accountName,
        cashier: z.closedBy,
        businessDate: z.businessDate,
        coversFrom: z.coversFrom === z.businessDate ? null : z.coversFrom,
        closedAt: z.closedAt,
        cash: {
          opening: z.opening,
          receipts: toAmount(receipts),
          stampDuty: toAmount(stampDuty),
          refunds: toAmount(refunds),
          expenses: toAmount(expenses),
          supplierPayments: toAmount(supplierPayments),
          transfers: toAmount(transfers),
          // Reversals, salaries, taxes and the first balance of a new cashbox.
          other: toAmount(D(z.expected).minus(z.opening).minus(named)),
          expected: z.expected,
          counted: z.counted,
          difference: z.difference,
          differenceReason: z.differenceReason,
        },
        denominations: Object.entries(z.counts ?? {})
          .map(([value, count]) => ({ value, count: count ?? 0 }))
          .sort((a, b) => D(b.value).cmp(a.value)),
        otherModes: z.otherMethods.map((m) => ({
          mode: m.mode,
          count: m.count,
          total: m.amount,
        })),
        sales: {
          documentCount: z.sales.invoices + z.sales.avoirs,
          byRate: z.sales.tva.map((r) => ({
            tvaRate: r.rate,
            baseHt: r.base,
            tvaAmount: r.amount,
          })),
          totalTtc: z.sales.invoicedTtc,
          avoirsTtc: z.sales.avoirTtc,
        },
        series: z.series.map(({ first, last }) => ({ first, last })),
        runningTotal: z.runningTotal,
        chainRange:
          z.firstSequenceNo && z.lastSequenceNo
            ? { first: z.firstSequenceNo, last: z.lastSequenceNo }
            : null,
        proof: { sequenceNo: z.sequenceNo, recordHash: z.recordHash },
      };
    },
  };
}
