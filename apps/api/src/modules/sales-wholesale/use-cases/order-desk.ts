import type { PlatformTx, Prisma, TenantTx } from '../../../platform/database/index.js';
import type { DossierContext } from '../../../platform/kernel/index.js';
import type { DeskGoods, DeskLine, DeskPage, OrderDesk } from '../contract.js';
import { fromDbDate, fromNullableDate, toDbDate } from '../domain/calendar.js';
import { invalidField } from '../domain/errors.js';
import { D, max, owedOf, text4, ZERO } from '../domain/money.js';
import { computeTotals } from '../domain/totals.js';
import type { SalesDeps } from '../ports.js';
import { findClient, requireClient } from '../repository/clients.js';
import { findDocuments, usedQuantities, type LineRow } from '../repository/documents.js';
import {
  defaultWarehouse,
  draftingUseCases,
  tvaPolicy,
  type DraftInput,
  type DraftLine,
} from './drafting.js';
import { createEmptyDraft, draftUseCases } from './drafts.js';
import { receivableUseCases } from './receivables.js';

/** Latest first, after a row already shown. */
const before = ({ after }: DeskPage) =>
  after
    ? {
        OR: [
          { issueDate: { lt: toDbDate(after[0]) } },
          { issueDate: toDbDate(after[0]), id: { lt: after[1] } },
        ],
      }
    : {};
const latestFirst = [{ issueDate: 'desc' }, { id: 'desc' }] as const;
const pageOf = <T>(rows: readonly T[], { limit }: DeskPage) => ({
  items: rows.slice(0, limit),
  hasMore: rows.length > limit,
});

/** An order here is always for goods, in a packaging. */
const isGoods = <T extends { productId: string | null; packagingId: string | null }>(
  line: T,
): line is T & { productId: string; packagingId: string } =>
  line.productId !== null && line.packagingId !== null;

const ownOrders = (d: DossierContext, clientId: string): Prisma.SalesDocumentWhereInput => ({
  dossierId: d.dossierId,
  partnerId: clientId,
  type: 'BC',
  // Until it is confirmed, an order typed in the office is a note of the office.
  OR: [{ status: 'VALIDATED' }, { channel: 'PORTAL' }],
});

export function createOrderDesk(deps: SalesDeps): OrderDesk {
  const { catalog, deposits, fiscal } = deps;
  const drafting = draftingUseCases(deps);
  const drafts = draftUseCases(drafting);
  const receivables = receivableUseCases(deps);

  const inputOf = (clientId: string, lines: readonly DeskGoods[]): DraftInput => ({
    clientId,
    lines: lines.map(({ productId, packagingId, quantity }) => ({
      productId,
      packagingId,
      quantity,
    })),
  });

  async function resolved(
    tx: TenantTx,
    d: DossierContext,
    clientId: string,
    goods: readonly DeskGoods[],
  ) {
    const client = await requireClient(tx, d.dossierId, clientId);
    const input = inputOf(clientId, goods);
    const warehouseId = await defaultWarehouse(tx, d);
    const header = drafting.headerOf(d, 'BC', input, client, null, warehouseId, {});
    const lines = await drafting.resolveLines(tx, d, header, client, input.lines, new Map());
    const rules = await fiscal.rulesetOn(tx, header.issueDate);
    const totals = computeTotals(
      rules,
      lines.map((line, index) => ({ ...line, lineNo: index + 1 })),
      header.discount,
    );
    return { lines, totals };
  }

  const ofDraft = (line: DraftLine, labelsAr: ReadonlyMap<string, string | null>): DeskLine[] =>
    isGoods(line)
      ? [
          {
            productId: line.productId,
            packagingId: line.packagingId,
            name: line.description,
            nameAr: line.descriptionAr,
            packaging: line.packagingLabel ?? '',
            packagingAr: labelsAr.get(line.packagingId) ?? null,
            quantity: line.packagingQuantity,
          },
        ]
      : [];

  const ofRow = (line: LineRow, used: ReturnType<typeof D>) =>
    isGoods(line)
      ? [
          {
            productId: line.productId,
            packagingId: line.packagingId,
            name: line.description,
            nameAr: line.descriptionAr,
            packaging: line.packagingLabel ?? '',
            packagingAr: line.packaging?.nameAr ?? null,
            quantity: line.packagingQuantity.toFixed(4),
            isFree: line.isFreeGoods,
            unitPriceHt: line.unitPriceHt.toFixed(4),
            discountRate: line.discountRate.toFixed(4),
            lineHt: line.lineHt.toFixed(4),
            delivered: text4(used.times(D(line.packagingQuantity)).div(D(line.quantity))),
          },
        ]
      : [];

  return {
    async client(tx, d, clientId) {
      const client = await findClient(tx, d.dossierId, clientId);
      if (!client) return null;
      const codeOf = await tvaPolicy(tx, d, client);
      const { tvaRates } = await fiscal.rulesetOn(tx, d.fiscalDate);
      const rates = new Map(tvaRates.map(({ code, rate }) => [code, text4(D(rate))]));
      return {
        name: client.legalName,
        nameAr: client.legalNameAr,
        address: client.address,
        priceTierId: client.account.priceTierId,
        isBlocked: client.account.isBlocked,
        isArchived: client.archivedAt !== null,
        tvaRateOf: (code) => rates.get(codeOf(code)) ?? '0.0000',
      };
    },

    async price(tx, d, clientId, goods) {
      const { account } = await requireClient(tx, d.dossierId, clientId);
      const { lines: listed } = await catalog.price(tx, d, {
        date: d.fiscalDate,
        partnerId: clientId,
        priceTierId: account.priceTierId,
        lines: goods.map((line, index) => ({
          key: `${index}`,
          productId: line.productId,
          packagingId: line.packagingId,
          packagingQuantity: line.quantity,
        })),
      });
      const sellable = goods.filter((_, index) => typeof listed[index]?.unitPriceHt === 'string');
      const { lines, totals } = await resolved(tx, d, clientId, sellable);
      const typed = lines.filter((line) => line.freeForLineId === null);
      const amounts = new Map(lines.map((line, index) => [line.id, totals.lines[index]]));
      const gifts = lines.filter((line) => line.freeForLineId !== null);
      const facts = await catalog.products(tx, [
        ...new Set(gifts.flatMap((gift) => gift.productId ?? [])),
      ]);
      const labelsAr = new Map(
        [...facts.values()].flatMap(({ packagings }) =>
          packagings.map(({ id, labelAr }) => [id, labelAr] as const),
        ),
      );
      return {
        lines: goods.map((line) => {
          const own = typed[sellable.indexOf(line)];
          if (!own) return { unitPriceHt: null, discountRate: '0.0000', lineHt: null, free: [] };
          return {
            unitPriceHt: own.unitPriceHt,
            discountRate: own.discountRate,
            lineHt: text4(amounts.get(own.id)?.ht ?? ZERO),
            free: gifts
              .filter((gift) => gift.freeForLineId === own.id)
              .flatMap((gift) => ofDraft(gift, labelsAr)),
          };
        }),
        totals: {
          ht: text4(totals.ht),
          tva: text4(totals.tva),
          ttc: text4(totals.ttc),
          deposits: await deposits.estimate(tx, d, lines),
        },
      };
    },

    async place(tx, d, { clientId, lines, ...header }) {
      const id = await createEmptyDraft(tx, d, {
        type: 'BC',
        channel: 'PORTAL',
        partnerId: clientId,
        issueDate: d.fiscalDate,
        invoiceKind: null,
      });
      const input = {
        ...inputOf(clientId, lines),
        customerOrderRef: header.customerOrderRef ?? undefined,
        deliveryAddress: header.deliveryAddress ?? undefined,
        notes: header.notes ?? undefined,
      };
      await drafting.compose(tx, d, id, 'BC', input, null);
      return id;
    },

    async withdraw(tx, d, { clientId, orderId, reason }) {
      // Locked first: the office may be confirming it at this very moment.
      const [found] = await tx.$queryRaw<{ version: number; status: string }[]>`
        SELECT version, status::text AS status FROM sales_documents
         WHERE tenant_id = ${d.tenantId}::uuid AND dossier_id = ${d.dossierId}::uuid
           AND id = ${orderId}::uuid AND partner_id = ${clientId}::uuid
           AND type = 'BC' AND channel = 'PORTAL'
           FOR UPDATE`;
      if (found?.status !== 'DRAFT') return false;
      await drafts.discard(tx, d, orderId, { version: found.version, reason });
      return true;
    },

    async orders(tx, d, clientId, page) {
      const rows = await tx.salesDocument.findMany({
        where: { AND: [ownOrders(d, clientId), before(page)] },
        orderBy: [...latestFirst],
        take: page.limit + 1,
        select: {
          ...summaryColumns,
          _count: { select: { salesDocumentLines: { where: { isFreeGoods: false } } } },
        },
      });
      return pageOf(
        rows.map(({ _count, ...row }) => summaryOf(row, _count.salesDocumentLines)),
        page,
      );
    },

    async order(tx, d, clientId, orderId) {
      const mine = await tx.salesDocument.count({
        where: { AND: [ownOrders(d, clientId), { id: orderId }] },
      });
      const [row] = mine === 0 ? [] : await findDocuments(tx, d.dossierId, [orderId]);
      if (!row) return null;
      const used = await usedQuantities(
        tx,
        d,
        row.salesDocumentLines.map((line) => line.id),
      );
      const deliveries = await tx.salesDocument.findMany({
        where: {
          dossierId: d.dossierId,
          type: { in: ['BL', 'FACTURE'] },
          status: 'VALIDATED',
          salesDocumentLinksAsTarget: { some: { sourceId: orderId } },
        },
        orderBy: [{ issueDate: 'asc' }, { number: 'asc' }],
        select: { number: true, issueDate: true },
      });
      return {
        ...summaryOf(row, row.salesDocumentLines.filter((line) => !line.isFreeGoods).length),
        customerOrderRef: row.customerOrderRef,
        deliveryAddress: row.deliveryAddress,
        notes: row.notes,
        discardReason: row.discardReason,
        lines: row.salesDocumentLines.flatMap((line) => ofRow(line, used.get(line.id) ?? ZERO)),
        totals: {
          ht: row.totalHt.toFixed(4),
          tva: row.totalTva.toFixed(4),
          ttc: row.totalTtc.toFixed(4),
          deposits: row.packagingDepositTotal.toFixed(4),
        },
        deliveries: deliveries.map(({ number, issueDate }) => ({
          number: number ?? '',
          date: fromDbDate(issueDate),
        })),
      };
    },

    async received(tx, d, { isWaiting, after, limit }) {
      const rows = await tx.salesDocument.findMany({
        where: {
          dossierId: d.dossierId,
          ...FROM_PORTAL,
          ...(isWaiting && { status: 'DRAFT' }),
          // Ids rise with time.
          ...(after && { id: isWaiting ? { gt: after } : { lt: after } }),
        },
        orderBy: { id: isWaiting ? 'asc' : 'desc' },
        take: limit + 1,
        select: {
          ...summaryColumns,
          version: true,
          partnerId: true,
          partner: { select: { legalName: true, legalNameAr: true } },
          _count: { select: { salesDocumentLines: { where: { isFreeGoods: false } } } },
        },
      });
      return pageOf(
        rows.map(({ _count, partner, partnerId, version, ...row }) => ({
          ...summaryOf(row, _count.salesDocumentLines),
          clientId: partnerId,
          clientName: partner.legalName,
          clientNameAr: partner.legalNameAr,
          version,
        })),
        { limit },
      );
    },

    waiting: (tx, d) =>
      tx.salesDocument.count({
        where: { dossierId: d.dossierId, ...FROM_PORTAL, status: 'DRAFT' },
      }),

    async usualProducts(tx, d, clientId, { since, limit }) {
      const rows = await tx.$queryRaw<{ id: string }[]>`
        SELECT l.product_id AS id
          FROM sales_document_lines l
          JOIN sales_documents s ON s.tenant_id = l.tenant_id AND s.id = l.document_id
         WHERE s.tenant_id = ${d.tenantId}::uuid AND s.dossier_id = ${d.dossierId}::uuid
           AND s.partner_id = ${clientId}::uuid AND s.status = 'VALIDATED'
           AND s.type IN ('BC', 'BL', 'FACTURE') AND s.issue_date >= ${since}::date
           AND l.product_id IS NOT NULL AND NOT l.is_free_goods
         GROUP BY l.product_id
         ORDER BY count(DISTINCT s.issue_date) DESC, max(s.issue_date) DESC, l.product_id
         LIMIT ${limit}`;
      return rows.map((row) => row.id);
    },

    async account(tx, d, clientId) {
      const { buckets } = await receivables.clientAging(tx, d, clientId);
      const late = [buckets.d0to30, buckets.d31to60, buckets.d61to90, buckets.over90];
      return {
        exposure: await receivables.exposure(tx, d, clientId),
        overdue: text4(late.reduce((total, amount) => total.plus(D(amount)), ZERO)),
        open: (await receivables.openItems(tx, d, clientId)).items,
      };
    },

    statement: (tx, d, clientId, period) => {
      if (period.to > d.fiscalDate) throw invalidField('to', 'in_future');
      return receivables.statement(tx, d, clientId, period);
    },

    async invoices(tx, d, clientId, page) {
      const rows = await tx.salesDocument.findMany({
        where: {
          dossierId: d.dossierId,
          partnerId: clientId,
          status: 'VALIDATED',
          type: { in: ['FACTURE', 'AVOIR'] },
          ...before(page),
        },
        orderBy: [...latestFirst],
        take: page.limit + 1,
        select: {
          id: true,
          type: true,
          number: true,
          issueDate: true,
          dueDate: true,
          totalTtc: true,
          packagingDepositTotal: true,
          settledAmount: true,
          cancellationStatus: true,
        },
      });
      return pageOf(
        rows.map((row) => {
          const owed = owedOf(row);
          return {
            id: row.id,
            type: row.type === 'AVOIR' ? ('AVOIR' as const) : ('FACTURE' as const),
            number: row.number ?? '',
            date: fromDbDate(row.issueDate),
            dueDate: fromNullableDate(row.dueDate),
            amount: text4(owed),
            left: text4(max(owed.minus(D(row.settledAmount)), ZERO)),
            isCancelled: row.cancellationStatus === 'CANCELLED',
          };
        }),
        page,
      );
    },

    async hasInvoice(tx, d, clientId, id) {
      const found = await tx.salesDocument.count({
        where: {
          dossierId: d.dossierId,
          id,
          partnerId: clientId,
          status: 'VALIDATED',
          type: { in: ['FACTURE', 'AVOIR'] },
        },
      });
      return found > 0;
    },
  };
}

const FROM_PORTAL = { type: 'BC', channel: 'PORTAL' } as const;
/** Of every company of a customer, for whoever switches the portal off. */
export const waitingPortalOrders = (tx: PlatformTx, tenantId: string): Promise<number> =>
  tx.salesDocument.count({ where: { tenantId, ...FROM_PORTAL, status: 'DRAFT' } });

const summaryColumns = {
  id: true,
  status: true,
  fulfilmentStatus: true,
  channel: true,
  number: true,
  draftRef: true,
  issueDate: true,
  totalTtc: true,
} as const;

type SummaryColumns = Pick<
  Awaited<ReturnType<typeof findDocuments>>[number],
  keyof typeof summaryColumns
>;
const summaryOf = (row: SummaryColumns, lineCount: number) => ({
  id: row.id,
  status: row.status,
  fulfilment: row.fulfilmentStatus,
  isFromPortal: row.channel === 'PORTAL',
  number: row.number,
  draftRef: row.draftRef,
  date: fromDbDate(row.issueDate),
  lineCount,
  totalTtc: row.totalTtc.toFixed(4),
});
