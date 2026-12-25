import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  type DossierContext,
  type ValidationScope,
} from '../../../platform/kernel/index.js';
import type { DepositRequest } from '../../inventory/index.js';
import { invalidField } from '../domain/errors.js';
import { D, min, owedOf, round2, text4, ZERO, type Money } from '../domain/money.js';
import type { SalesDeps } from '../ports.js';
import type { DocumentRow } from '../repository/documents.js';

type Chosen = NonNullable<z.output<typeof api.salesDocuments.save.body>['packagingDeposits']>;
type Counted = ReadonlyMap<string, Money>;

interface PackedLine {
  readonly packagingId: string | null;
  readonly packagingQuantity: string;
  readonly quantity: string;
  readonly sourceLineId: string | null;
}
interface Draft {
  readonly id: string;
  readonly partnerId: string;
  readonly lines: readonly PackedLine[];
  readonly sources: readonly DocumentRow[];
  /** What the user typed. Left out: what the lines call for. */
  readonly chosen: Chosen | undefined;
}
interface CreditDraft extends Omit<Draft, 'sources'> {
  readonly invoice: DocumentRow;
  readonly reason: DocumentRow['avoirReason'];
  readonly returnsGoods: boolean;
}

const asChosen = (counted: Counted): Chosen =>
  [...counted]
    .filter(([, quantity]) => quantity.gt(ZERO))
    .map(([returnableId, quantity]) => ({ returnableId, quantity: text4(quantity) }));

/** Whether these lines take over every line of the earlier documents, in full. */
function takesAll(lines: readonly PackedLine[], sources: readonly DocumentRow[]): boolean {
  const wanted = sources.flatMap((source) => source.salesDocumentLines);
  return (
    wanted.length > 0 &&
    wanted.length === lines.length &&
    wanted.every((line) =>
      lines.some((l) => l.sourceLineId === line.id && D(l.quantity).eq(D(line.quantity))),
    )
  );
}

/** Returnable crates and bottles that go with a sale. Inventory counts them and knows their price. */
export function packagingUseCases({ deposits }: Pick<SalesDeps, 'deposits'>) {
  /** How many of each packaging these documents carry together. */
  async function countOn(tx: TenantTx, documentIds: readonly string[]): Promise<Counted> {
    const counted = new Map<string, Money>();
    if (documentIds.length === 0) return counted;
    for (const items of (await deposits.read(tx, documentIds)).values()) {
      for (const { returnableId, quantity } of items) {
        counted.set(returnableId, (counted.get(returnableId) ?? ZERO).plus(D(quantity)));
      }
    }
    return counted;
  }

  /** What an invoice billed, less what earlier avoirs credited. */
  async function leftOn(tx: TenantTx, d: DossierContext, invoiceId: string): Promise<Counted> {
    const billed = await countOn(tx, [invoiceId]);
    if (billed.size === 0) return billed;
    const avoirs = await tx.salesDocument.findMany({
      where: { dossierId: d.dossierId, correctsId: invoiceId, type: 'AVOIR', status: 'VALIDATED' },
      select: { id: true },
    });
    const credited = await countOn(
      tx,
      avoirs.map((avoir) => avoir.id),
    );
    return new Map(
      [...billed].map(([id, quantity]) => [id, quantity.minus(credited.get(id) ?? ZERO)]),
    );
  }

  /**
   * A cancelled invoice whose BLs will be invoiced again: the money goes back, the crates stay
   * with the client, and the next invoice bills them.
   */
  async function onlyMoney(
    tx: TenantTx,
    avoir: Pick<CreditDraft, 'reason' | 'returnsGoods'> & { readonly invoiceId: string },
  ): Promise<boolean> {
    if (avoir.reason !== 'CANCELLATION' || avoir.returnsGoods) return false;
    const deliveries = await tx.salesDocumentLink.count({
      where: { targetId: avoir.invoiceId, source: { type: 'BL' } },
    });
    return deliveries > 0;
  }

  const stateOf = (avoir: DocumentRow) => ({
    invoiceId: avoir.correctsId ?? '',
    reason: avoir.avoirReason,
    returnsGoods: avoir.salesDocumentLines.some((line) => line.warehouseId !== null),
  });

  return {
    /** Stores the packaging of a draft and answers what it adds to the debt. */
    async onDraft(tx: TenantTx, d: DossierContext, draft: Draft): Promise<Money> {
      const { id, partnerId, lines, sources, chosen } = draft;
      const sourceDocumentIds = sources.map((source) => source.id);
      const counted =
        chosen === undefined && takesAll(lines, sources)
          ? asChosen(await countOn(tx, sourceDocumentIds))
          : chosen;
      const request = {
        kind: 'SALE',
        documentId: id,
        partnerId,
        direction: 'CHARGE',
        sourceDocumentIds,
        lines,
        chosen: counted,
      } as const;
      return D((await deposits.prepare(tx, d, request)).total);
    },

    async onCreditNote(tx: TenantTx, d: DossierContext, draft: CreditDraft): Promise<Money> {
      const { invoice, reason, returnsGoods, lines } = draft;
      const left = await leftOn(tx, d, invoice.id);
      for (const [index, item] of (draft.chosen ?? []).entries()) {
        if (D(item.quantity).gt(left.get(item.returnableId) ?? ZERO)) {
          throw invalidField(`packagingDeposits.${index}.quantity`, 'exceeds_invoice');
        }
      }
      const isMoney = await onlyMoney(tx, { invoiceId: invoice.id, reason, returnsGoods });
      const request: Omit<DepositRequest, 'chosen'> = {
        kind: 'SALE',
        documentId: draft.id,
        partnerId: invoice.partnerId,
        // Inventory lowers a credit to the crates the client still holds. Here none comes back.
        direction: isMoney ? 'CHARGE' : 'CREDIT',
        sourceDocumentIds: [invoice.id],
        lines,
      };
      const store = (chosen?: Chosen) => deposits.prepare(tx, d, { ...request, chosen });
      if (draft.chosen) return D((await store(draft.chosen)).total);

      const givesBack = returnsGoods || reason === 'CANCELLATION';
      if (!givesBack || left.size === 0) return D((await store([])).total);
      if (isMoney && takesAll(lines, [invoice])) return D((await store(asChosen(left))).total);

      const { total, items } = await store();
      const most = (id: string) => left.get(id) ?? ZERO;
      if (items.every((item) => D(item.quantity).lte(most(item.returnableId)))) return D(total);
      // The invoice billed fewer than its lines call for.
      const lowered = items.map(
        (item) => [item.returnableId, min(D(item.quantity), most(item.returnableId))] as const,
      );
      return D((await store(asChosen(new Map(lowered)))).total);
    },

    /** Balances and earlier avoirs may have changed since the draft was saved. */
    async requireSame(tx: TenantTx, d: DossierContext, document: DocumentRow): Promise<void> {
      const stored = (await deposits.read(tx, [document.id])).get(document.id) ?? [];
      if (stored.length === 0 && D(document.packagingDepositTotal).eq(ZERO)) return;
      const isAvoir = document.type === 'AVOIR';
      const avoir = stateOf(document);
      const left = isAvoir ? await leftOn(tx, d, avoir.invoiceId) : null;
      const isMoney = isAvoir && (await onlyMoney(tx, avoir));
      const { total } = await deposits.prepare(tx, d, {
        kind: 'SALE',
        documentId: document.id,
        partnerId: document.partnerId,
        direction: isAvoir && !isMoney ? 'CREDIT' : 'CHARGE',
        sourceDocumentIds: document.salesDocumentLinksAsTarget.map((link) => link.sourceId),
        lines: [],
        chosen: stored.flatMap(({ returnableId, quantity, unitDeposit, amount }) => {
          const kept = left ? min(D(quantity), left.get(returnableId) ?? ZERO) : D(quantity);
          if (kept.lte(ZERO)) return [];
          // The average of several BLs is longer than what is stored. It is worked out again.
          const isExact = round2(D(quantity).times(D(unitDeposit))).eq(D(amount));
          return [
            { returnableId, quantity: text4(kept), unitDeposit: isExact ? unitDeposit : undefined },
          ];
        }),
      });
      if (!D(total).eq(D(document.packagingDepositTotal))) {
        throw new AppError('sales.total_changed', {
          params: {
            expected: text4(owedOf(document)),
            actual: text4(D(document.totalTtc).plus(D(total))),
          },
        });
      }
    },

    /** The crates follow the goods, so a Devis or an order moves none. */
    async move(tx: TenantTx, v: ValidationScope, document: DocumentRow): Promise<void> {
      const { type } = document;
      if (type === 'DEVIS' || type === 'BC') return;
      if (type === 'AVOIR' && (await onlyMoney(tx, stateOf(document)))) return;
      await deposits.move(tx, v, {
        kind: 'SALE',
        documentId: document.id,
        partnerId: document.partnerId,
        direction: type === 'AVOIR' ? 'CREDIT' : 'CHARGE',
        sourceDocumentIds: document.salesDocumentLinksAsTarget.map((link) => link.sourceId),
      });
    },
  };
}
