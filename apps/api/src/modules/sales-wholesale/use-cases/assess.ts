import { isOpen } from '@zaki/contracts';
import type { TenantTx } from '../../../platform/database/index.js';
import type { DossierContext } from '../../../platform/kernel/index.js';
import { marginOf } from '../../catalog-colisage/index.js';
import { daysBetween, fromDbDate } from '../domain/calendar.js';
import { decideCredit, type Balance, type CreditDecision } from '../domain/credit.js';
import { checkedNumbers, missingFields, type IdentityField } from '../domain/identity.js';
import { D, owedOf, sum, ZERO, type Money } from '../domain/money.js';
import { changedPrices, discountsMore, unitNet, type OfferedLine } from '../domain/pricing.js';
import { isAcceptable, verificationState } from '../domain/verification.js';
import { clientChecks, termsOf, type ClientRow } from '../repository/clients.js';
import {
  findDocuments,
  usedQuantities,
  type DocumentRow,
  type LineRow,
} from '../repository/documents.js';
import type { SalesDeps } from '../ports.js';
import { leftToInvoice } from './uninvoiced.js';

/** The line that a document delivers, invoices or credits. A line comes from one at most. */
export const sourceOf = (line: LineRow) => line.salesLineLinksAsTargetLine[0]?.sourceLine ?? null;
const isInvoicedDelivery = (line: LineRow) => sourceOf(line)?.document.type === 'BL';

/**
 * Whether an avoir gives the cost of this line back: the goods return, or the sale is cancelled
 * and will be invoiced again. Goods the client keeps or destroyed stay a cost.
 */
const givesCostBack = (document: DocumentRow, line: LineRow): boolean =>
  line.warehouseId !== null || document.avoirReason === 'CANCELLATION';

/** Whether goods leave on this line now. Goods of a BL have already left. */
export const leavesStock = (document: DocumentRow, line: LineRow): boolean =>
  line.product?.kind === 'GOODS' &&
  (document.type === 'BL' || (document.type === 'FACTURE' && !isInvoicedDelivery(line)));

/** Whether this document gives the client more than they already had. */
export const isNewSale = (document: DocumentRow): boolean =>
  document.type === 'BL' ||
  (document.type === 'FACTURE' &&
    document.salesDocumentLines.some((line) => !isInvoicedDelivery(line)));

type Margin = ReturnType<typeof marginOf>;

export interface LineCost {
  /** For one base unit. Null for a service, or when the product never had stock. */
  readonly unitCost: Money | null;
  readonly margin: Margin;
  readonly minimum: Money | null;
}

/** Cost and margin of each line. Bonus goods weigh on the line that earned them. */
export function costLines(
  lines: readonly LineRow[],
  unitCosts: ReadonlyMap<string, Money>,
  minimums: ReadonlyMap<string, string | null>,
): Map<string, LineCost> {
  const costOf = (line: LineRow): Money | null => {
    const unit = unitCosts.get(line.id);
    return unit ? unit.times(D(line.quantity)) : null;
  };
  return new Map(
    lines.map((line) => {
      const unitCost = unitCosts.get(line.id) ?? null;
      const minimumRate = line.productId ? (minimums.get(line.productId) ?? null) : null;
      const minimum = minimumRate === null ? null : D(minimumRate);
      const bonuses = lines.filter((other) => other.freeForLineId === line.id).map(costOf);
      const own = costOf(line);
      const cost =
        own === null || bonuses.includes(null)
          ? null
          : sum([own, ...bonuses.flatMap((c) => c ?? [])]);
      // Judged with the line it was given for.
      const lineHt = line.freeForLineId ? null : D(line.lineHt);
      return [line.id, { unitCost, minimum, margin: marginOf({ lineHt, cost, minimum }) }];
    }),
  );
}

export interface PriceCheck {
  readonly changed: readonly OfferedLine[];
  readonly discountsMore: boolean;
}

export function assessment({ catalog, inventory, partners }: SalesDeps) {
  return {
    /**
     * What each line costs: frozen if it is, else that of the BL, else today's average. Goods from
     * a van are costed after their BL was closed, so only stock knows.
     */
    async costs(tx: TenantTx, d: DossierContext, document: DocumentRow) {
      const goods = document.salesDocumentLines.filter(
        (line) =>
          line.product?.kind === 'GOODS' &&
          (document.type !== 'AVOIR' || givesCostBack(document, line)),
      );
      const productIds = [...new Set(goods.flatMap((line) => line.productId ?? []))];
      const facts = await catalog.products(tx, productIds);
      const current = await inventory.costs(tx, d, productIds);
      const late = goods.flatMap((line) => {
        const source = line.unitCost ? null : sourceOf(line);
        return source && !source.unitCost ? [source.id] : [];
      });
      const lateCosts = late.length > 0 ? await inventory.saleCosts(tx, d, late) : null;
      const unitCosts = new Map<string, Money>();
      for (const line of goods) {
        const unit =
          line.unitCost ??
          sourceOf(line)?.unitCost ??
          lateCosts?.get(sourceOf(line)?.id ?? '') ??
          (document.status === 'DRAFT' ? current.get(line.productId ?? '') : null);
        if (unit) unitCosts.set(line.id, D(unit));
      }
      const minimums = new Map([...facts].map(([id, product]) => [id, product.minMarginRate]));
      return costLines(document.salesDocumentLines, unitCosts, minimums);
    },

    /** Compares every price with the client's tariff, or with the document it comes from. */
    async prices(tx: TenantTx, d: DossierContext, document: DocumentRow): Promise<PriceCheck> {
      const lines = document.salesDocumentLines.filter((line) => line.productId !== null);
      const fresh = lines.filter((line) => !sourceOf(line));
      const paid = fresh.filter((line) => !line.isFreeGoods);
      const tariff = await catalog.price(tx, d, {
        date: fromDbDate(document.issueDate),
        partnerId: document.partnerId,
        priceTierId: document.priceTierId,
        lines: paid.flatMap((line) =>
          line.productId && line.packagingId
            ? [
                {
                  key: line.id,
                  productId: line.productId,
                  packagingId: line.packagingId,
                  packagingQuantity: line.packagingQuantity.toFixed(4),
                },
              ]
            : [],
        ),
      });
      const listed = new Map(tariff.lines.map((line) => [line.key, line]));
      const granted = new Map<string, Money>();
      for (const gift of tariff.freeGoods) {
        const key = `${gift.promotionId}:${gift.packagingId}`;
        granted.set(key, (granted.get(key) ?? ZERO).plus(D(gift.packagingQuantity)));
      }

      const offered = lines.map((line): OfferedLine => {
        const { lineNo, isFreeGoods, promotionId, packagingId } = line;
        const measures = {
          packagingQuantity: D(line.packagingQuantity),
          quantity: D(line.quantity),
          unitPriceHt: D(line.unitPriceHt),
        };
        const own = unitNet({ ...measures, discountRate: D(line.discountRate) });
        const source = sourceOf(line);
        if (source) {
          return {
            lineNo,
            unitNet: own,
            expected: unitNet({
              unitPriceHt: D(source.unitPriceHt),
              discountRate: D(source.discountRate),
              packagingQuantity: D(source.packagingQuantity),
              quantity: D(source.quantity),
            }),
          };
        }
        if (isFreeGoods) {
          const key = `${promotionId}:${packagingId}`;
          const left = (granted.get(key) ?? ZERO).minus(measures.packagingQuantity);
          granted.set(key, left);
          // Given by hand, or by a promotion that has ended since: worth its normal price.
          const expected = left.gte(ZERO) ? ZERO : unitNet({ ...measures, discountRate: ZERO });
          return { lineNo, unitNet: own, expected };
        }
        const list = listed.get(line.id);
        return {
          lineNo,
          unitNet: own,
          expected: list?.unitPriceHt
            ? unitNet({
                ...measures,
                unitPriceHt: D(list.unitPriceHt),
                discountRate: D(list.discountRate),
              })
            : null,
        };
      });
      const amounts = (of: Pick<DocumentRow, 'totalHt' | 'globalDiscountAmount'>) => ({
        totalHt: D(of.totalHt),
        globalDiscountAmount: D(of.globalDiscountAmount),
      });
      return {
        changed: changedPrices(offered),
        discountsMore: discountsMore(
          amounts(document),
          lines.flatMap((line) => {
            const source = sourceOf(line);
            return source ? [amounts(source.document)] : [];
          }),
        ),
      };
    },

    /** What the BLs behind a Facture stop putting at risk once it is validated. */
    async released(tx: TenantTx, d: DossierContext, document: DocumentRow): Promise<Money> {
      if (document.type !== 'FACTURE') return ZERO;
      const links = document.salesDocumentLines.flatMap((l) => l.salesLineLinksAsTargetLine);
      const deliveryIds = links
        .filter((link) => link.sourceLine.document.type === 'BL')
        .map((link) => link.sourceLine.documentId);
      if (deliveryIds.length === 0) return ZERO;
      const taken = new Map<string, Money>();
      for (const link of links) {
        taken.set(link.sourceLineId, (taken.get(link.sourceLineId) ?? ZERO).plus(D(link.quantity)));
      }
      return exposureDrop(tx, d, [...new Set(deliveryIds)], taken);
    },

    /** `paid` is what the client gives at once, checks left out: a check may still bounce. */
    async credit(
      tx: TenantTx,
      d: DossierContext,
      document: DocumentRow,
      client: ClientRow,
      paid: Money,
    ): Promise<CreditDecision & { balance: Balance; daysLate: number; hasOverdue: boolean }> {
      const view = await partners.ledger.balance(tx, d, { partnerId: client.id, side: 'CUSTOMER' });
      const balance: Balance = {
        balance: D(view.balance),
        uninvoiced: D(view.uninvoicedDeliveries),
        checks: D(view.checksInPortfolio),
      };
      const { oldestDueDate } = view;
      const added = isNewSale(document)
        ? owedOf(document)
            .minus(await this.released(tx, d, document))
            .minus(paid)
        : ZERO;
      const allowed = client.account.maxOverdueDays;
      const late = oldestDueDate === null ? 0 : daysBetween(oldestDueDate, d.fiscalDate);
      return {
        balance,
        daysLate: late,
        hasOverdue: late > (allowed ?? 0),
        ...decideCredit(
          balance,
          termsOf(client.account),
          added,
          isOpen({ flag: 'hard_block_credit_limit' }, d.entitlements),
        ),
      };
    },

    /** What the client's file lacks for a document that hands over goods or an invoice. */
    async identity(
      tx: TenantTx,
      d: DossierContext,
      document: DocumentRow,
      client: ClientRow,
    ): Promise<{ readonly missing: readonly IdentityField[]; readonly unverified: boolean }> {
      if (document.type !== 'BL' && document.type !== 'FACTURE') {
        return { missing: [], unverified: false };
      }
      const missing = missingFields(client);
      if (!isOpen({ flag: 'require_client_rc_nif_verified' }, d.entitlements)) {
        return { missing, unverified: false };
      }
      const checks = await clientChecks(tx, client.id);
      const values = { RC: client.rc, NIF: client.nif };
      const unverified = checkedNumbers(client.kind).some(
        (kind) => !isAcceptable(verificationState(checks, kind, values[kind], d.now)),
      );
      return { missing, unverified };
    },
  };
}

/** How much less the BLs put at risk once `taken` more of their lines is invoiced. */
export async function exposureDrop(
  tx: TenantTx,
  d: DossierContext,
  deliveryIds: readonly string[],
  taken: ReadonlyMap<string, Money>,
): Promise<Money> {
  const deliveries = await findDocuments(tx, d.dossierId, deliveryIds);
  const used = await usedQuantities(
    tx,
    d,
    deliveries.flatMap((delivery) => delivery.salesDocumentLines.map((line) => line.id)),
  );
  return sum(
    deliveries.map((delivery) => {
      const at = (more: ReadonlyMap<string, Money>) =>
        leftToInvoice(delivery, (id) => (used.get(id) ?? ZERO).plus(more.get(id) ?? ZERO));
      return at(new Map()).minus(at(taken));
    }),
  );
}
