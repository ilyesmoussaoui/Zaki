import type { TenantTx } from '../../../platform/database/index.js';
import { AppError, type ValidationScope } from '../../../platform/kernel/index.js';
import type {
  NewLedgerEntry,
  OpenItem,
  PartnerLedger,
  PaymentMatch,
  SettlementListener,
} from '../contract.js';
import { D, sum, text4, ZERO, type Money } from '../domain/money.js';
import * as store from '../repository/ledger.js';

/** Who follows the settlement of a document: sales for clients, purchasing for suppliers. */
export type SettlementListeners = Readonly<
  Partial<Record<'CUSTOMER' | 'SUPPLIER', SettlementListener>>
>;

const refused = (path: string, code: string) =>
  new AppError('request.invalid', { fields: [{ path, code }] });

const openItem = (e: store.Entry): OpenItem & { partnerId: string } => ({
  partnerId: e.partnerId,
  entryId: e.id,
  kind: e.kind,
  amount: text4(e.amount),
  remaining: text4(e.remaining),
  date: e.date,
  dueDate: e.dueDate,
  reference: e.reference,
  salesDocumentId: e.salesDocumentId,
  purchaseDocumentId: e.purchaseDocumentId,
  paymentId: e.paymentId,
});

/** The invoice or avoir that made the entry. A payment names a document only as a hint. */
const documentOf = (e: store.Entry): string | null =>
  e.kind === 'FACTURE' || e.kind === 'AVOIR' ? (e.salesDocumentId ?? e.purchaseDocumentId) : null;

export function createLedger(listeners: SettlementListeners): PartnerLedger {
  /** Writes one allocation, or its opposite, and tells both documents what is settled now. */
  async function match(
    tx: TenantTx,
    v: ValidationScope,
    date: string,
    pair: { debit: store.Entry; credit: store.Entry; amount: Money; reversesId?: string },
  ): Promise<{ debit: store.Entry; credit: store.Entry }> {
    const allocationId = await store.insertAllocation(tx, v, date, {
      debitEntryId: pair.debit.id,
      creditEntryId: pair.credit.id,
      amount: pair.amount,
      ...(pair.reversesId === undefined ? {} : { reversesId: pair.reversesId }),
    });
    const debit = { ...pair.debit, remaining: pair.debit.remaining.minus(pair.amount) };
    const credit = { ...pair.credit, remaining: pair.credit.remaining.plus(pair.amount) };
    for (const [entry, other] of [
      [debit, credit],
      [credit, debit],
    ] as const) {
      const documentId = documentOf(entry);
      if (documentId === null) continue;
      await listeners[entry.side]?.settlementChanged(tx, v, {
        side: entry.side,
        documentId,
        allocationId,
        date,
        amount: text4(pair.amount),
        settledTotal: text4(entry.amount.minus(entry.remaining).abs()),
        paidByPaymentId: other.paymentId,
      });
    }
    return { debit, credit };
  }

  async function release(
    tx: TenantTx,
    v: ValidationScope,
    entryId: string,
    date: string,
  ): Promise<void> {
    const live = (await store.findAllocations(tx, v, [entryId])).filter((a) => !a.released);
    const entries = await entriesById(
      tx,
      v,
      live.flatMap((a) => [a.debitEntryId, a.creditEntryId]),
    );
    for (const a of live) {
      const after = await match(tx, v, date, {
        debit: known(entries, a.debitEntryId),
        credit: known(entries, a.creditEntryId),
        amount: a.amount.negated(),
        reversesId: a.id,
      });
      entries.set(after.debit.id, after.debit);
      entries.set(after.credit.id, after.credit);
    }
  }

  async function reverse(
    tx: TenantTx,
    v: ValidationScope,
    entry: NewLedgerEntry,
    originalId: string,
  ): Promise<string> {
    const [original] = await store.findEntries(tx, v, { ids: [originalId] });
    if (!original) throw new AppError('resource.not_found');
    if (await store.isReversed(tx, originalId)) {
      throw new AppError('resource.invalid_state', { params: { state: 'REVERSED' } });
    }
    if (
      original.partnerId !== entry.partnerId ||
      original.side !== entry.side ||
      !original.amount.negated().eq(D(entry.amount))
    ) {
      throw new Error(`Entry ${originalId} can only be reversed in full, for the same partner`);
    }
    await release(tx, v, originalId, entry.date);
    const id = await store.insertEntry(tx, v, entry);
    const both = await entriesById(tx, v, [originalId, id]);
    const [debit, credit] = original.amount.gt(ZERO) ? [originalId, id] : [id, originalId];
    await match(tx, v, entry.date, {
      debit: known(both, debit),
      credit: known(both, credit),
      amount: original.amount.abs(),
    });
    return id;
  }

  return {
    async post(tx, v, entry) {
      const amount = D(entry.amount);
      if (amount.eq(ZERO)) throw new Error('A ledger entry cannot be zero');
      if (entry.kind === 'OPENING' && (await store.hasOpening(tx, v, entry))) {
        throw new AppError('resource.already_exists');
      }
      const entryId =
        entry.reversesId === undefined
          ? await store.insertEntry(tx, v, entry)
          : await reverse(tx, v, entry, entry.reversesId);
      await store.moveBalance(tx, v, entry, { balance: amount });
      await store.refreshOldestDueDate(tx, v, entry);
      return { entryId };
    },

    async allocate(tx, v, request) {
      const entries = await entriesById(tx, v, [
        request.creditEntryId,
        ...request.to.map((part) => part.debitEntryId),
      ]);
      let credit = entries.get(request.creditEntryId);
      if (!credit?.amount.isNegative()) throw refused('creditEntryId', 'not_a_credit');
      for (const [index, part] of request.to.entries()) {
        const path = `to.${index}`;
        const debit = entries.get(part.debitEntryId);
        const amount = D(part.amount);
        if (
          !debit?.amount.isPositive() ||
          debit.partnerId !== credit.partnerId ||
          debit.side !== credit.side
        ) {
          throw refused(`${path}.debitEntryId`, 'not_a_debt');
        }
        if (amount.lte(ZERO)) throw refused(`${path}.amount`, 'not_positive');
        if (amount.gt(debit.remaining)) throw refused(`${path}.amount`, 'exceeds_debt');
        if (amount.gt(credit.remaining.negated()))
          throw refused(`${path}.amount`, 'exceeds_credit');
        const after = await match(tx, v, request.date, { debit, credit, amount });
        // The same debt may be named twice: the second time counts what the first one used.
        entries.set(debit.id, after.debit);
        credit = after.credit;
      }
      await store.refreshOldestDueDate(tx, v, credit);
    },

    async releaseAllocations(tx, v, request) {
      const [credit] = await store.findEntries(tx, v, { ids: [request.creditEntryId] });
      if (!credit?.amount.isNegative()) throw refused('creditEntryId', 'not_a_credit');
      await release(tx, v, credit.id, request.date);
      await store.refreshOldestDueDate(tx, v, credit);
    },

    async adjustExposure(tx, v, request) {
      await store.moveBalance(tx, v, request, {
        ...(request.uninvoicedDeliveries === undefined
          ? {}
          : { uninvoiced: D(request.uninvoicedDeliveries) }),
        ...(request.checksInPortfolio === undefined
          ? {}
          : { checks: D(request.checksInPortfolio) }),
      });
    },

    async balance(tx, ctx, partner) {
      const b = await store.readBalance(tx, ctx, partner);
      return {
        balance: text4(b.balance),
        uninvoicedDeliveries: text4(b.uninvoiced),
        checksInPortfolio: text4(b.checks),
        exposure: text4(sum([b.balance, b.uninvoiced, b.checks])),
        oldestDueDate: b.oldestDueDate,
      };
    },

    async openItems(tx, ctx, { entryIds, documentIds, partnerId, side, asOf }) {
      const filter = { partnerId, side, ids: entryIds, documentIds, asOf, onlyOpen: true };
      return (await store.findEntries(tx, ctx, filter)).map(openItem);
    },

    async allOpenItems(tx, ctx, side) {
      return (await store.findEntries(tx, ctx, { side, onlyOpen: true })).map(openItem);
    },

    async paymentEntries(tx, ctx, { paymentIds }) {
      const entries = (await store.findEntries(tx, ctx, { paymentIds })).filter(
        (e) => e.kind === 'PAYMENT' || e.kind === 'REFUND',
      );
      const allocations = await store.findAllocations(
        tx,
        ctx,
        entries.map((e) => e.id),
      );
      const others = await entriesById(
        tx,
        ctx,
        allocations.flatMap((a) => [a.debitEntryId, a.creditEntryId]),
      );
      return entries.map((e) => ({
        entryId: e.id,
        // The filter on payment ids leaves no entry without one.
        paymentId: e.paymentId ?? '',
        partnerId: e.partnerId,
        side: e.side,
        amount: text4(e.amount),
        remaining: text4(e.remaining),
        matches: allocations.flatMap((a): PaymentMatch[] => {
          if (a.debitEntryId !== e.id && a.creditEntryId !== e.id) return [];
          const other = known(others, a.debitEntryId === e.id ? a.creditEntryId : a.debitEntryId);
          if (other.reversesId === e.id) return [];
          return [
            {
              counterpartEntryId: other.id,
              counterpartDate: other.date,
              salesDocumentId: other.kind === 'PAYMENT' ? null : other.salesDocumentId,
              purchaseDocumentId: other.purchaseDocumentId,
              reference: other.reference,
              amount: text4(a.amount),
              date: a.date,
              at: a.at,
              released: a.released,
            },
          ];
        }),
      }));
    },

    customerMatches: (tx, ctx, request) => store.findCustomerMatches(tx, ctx, request),

    statement: (tx, ctx, { partnerId, side, ...period }) =>
      store.readStatement(tx, ctx, { partnerId, side }, period),
  };
}

async function entriesById(
  tx: TenantTx,
  c: store.Company,
  ids: readonly string[],
): Promise<Map<string, store.Entry>> {
  const entries = await store.findEntries(tx, c, { ids: [...new Set(ids)] });
  return new Map(entries.map((e) => [e.id, e]));
}

function known(entries: ReadonlyMap<string, store.Entry>, id: string): store.Entry {
  const entry = entries.get(id);
  if (!entry) throw new Error(`Allocation points to ledger entry ${id}, which does not exist`);
  return entry;
}
