import { D, sum, toAmount } from '@zaki/fiscal-engine';
import type { TenantTx } from '../../../platform/database/index.js';
import { userNames } from '../../auth-rbac/index.js';
import type { PrintSources } from '../../custom-fields/index.js';
import type { Partners } from '../../partners/index.js';
import { readClosing } from './closings.js';
import { dec, isoDate, money, moneyMode } from './convert.js';

type Prints = Pick<PrintSources, 'payment' | 'dailyClosing'>;

const isFound = async (rows: Promise<number>) => (await rows) > 0;

/** What the paper shows. The company and its logo are added by the printing module. */
export function printSources(partners: Partners): Prints {
  return {
    async payment(tx, ctx, id) {
      const row = await tx.payment.findFirst({
        where: { id, dossierId: ctx.dossierId, status: 'VALIDATED', partnerId: { not: null } },
        include: { treasuryTransactions: { include: { instrument: true } } },
      });
      const movement = row?.treasuryTransactions.find((t) => t.kind !== 'REVERSAL');
      const isReceipt = movement?.kind === 'CUSTOMER_RECEIPT';
      const isRefund = movement?.kind === 'CUSTOMER_REFUND';
      if (!row?.partnerId || !movement || !(isReceipt || isRefund)) return null;
      const partner = await partners.identity(tx, row.partnerId);
      const entries = await partners.ledger.paymentEntries(tx, ctx, { paymentIds: [id] });
      const cashiers = await userNames(tx, [row.validatedById]);
      const allocations = entries
        .flatMap((e) => e.matches)
        .filter((m) => !m.released && m.reference !== null)
        .map((m) => ({
          number: m.reference ?? '',
          issueDate: m.counterpartDate,
          amount: m.amount,
        }));
      const { instrument } = movement;
      return {
        type: 'PAYMENT_RECEIPT',
        direction: isReceipt ? 'RECEIVED' : 'REFUNDED',
        number: row.number ?? '',
        issueDate: isoDate(row.paymentDate),
        partner: { ...partner, address: partner.address ?? '' },
        mode: moneyMode(row.mode),
        reference: row.reference,
        bank: instrument?.bankName ?? null,
        dueDate: instrument && isoDate(instrument.dueDate),
        amount: money(row.amount),
        stampDuty: money(row.stampDuty),
        stampCredit: money(row.stampCredit),
        total: toAmount(dec(row.amount).plus(dec(row.stampDuty)).plus(dec(row.stampCredit))),
        allocations,
        unallocated: toAmount(dec(row.amount).minus(sum(allocations.map((a) => a.amount)))),
        cashier: cashiers.get(row.validatedById ?? '') ?? null,
        notes: row.notes,
        proof: {
          sequenceNo: String(movement.sequenceNo ?? ''),
          recordHash: movement.recordHash ?? '',
        },
      };
    },

    async dailyClosing(tx, ctx, id) {
      if (!(await isFound(countClosings(tx, ctx.dossierId, id)))) return null;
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

const countClosings = (tx: TenantTx, dossierId: string, id: string) =>
  tx.dailyClosing.count({ where: { id, dossierId } });
