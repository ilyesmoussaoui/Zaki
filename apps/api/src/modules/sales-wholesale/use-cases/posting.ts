import {
  amountInWordsAr,
  amountInWordsFr,
  salesDocumentPayload,
  type LegalRuleset,
} from '@zaki/fiscal-engine';
import { Prisma, type $Enums, type TenantTx } from '../../../platform/database/index.js';
import type { DossierContext, ValidationScope } from '../../../platform/kernel/index.js';
import { publishDomainEvent } from '../../../platform/outbox/index.js';
import type { ChainStamp } from '../../audit-isca/index.js';
import { freezeCustomFields } from '../../custom-fields/index.js';
import type { LegalNumber } from '../../fiscal-dz/index.js';
import type { StockResult } from '../../inventory/index.js';
import { fromDbDate } from '../domain/calendar.js';
import { invalidField } from '../domain/errors.js';
import { fulfilmentOf } from '../domain/flow.js';
import { D, min, owedOf, sum, text4, ZERO, type Money } from '../domain/money.js';
import { goodsTaxPoints } from '../domain/tax.js';
import type { TaxRow } from '../domain/totals.js';
import type { ClientRow } from '../repository/clients.js';
import {
  findDocuments,
  requireDocument,
  usedQuantities,
  type DocumentRow,
  type LineRow,
} from '../repository/documents.js';
import type { SalesDeps } from '../ports.js';
import { exposureDrop, leavesStock, sourceOf } from './assess.js';
import { buyerOf, sellerOf } from './parties.js';
import { recordOf } from './record.js';
import type { Approvals } from './rules.js';
import { taxPartnerOf } from './settlement.js';

/** Writes a sale into the books: paper, stock, tax, debt, proof, and the documents behind it. */
export function postingUseCases({ partners, inventory, fiscal, audit }: SalesDeps) {
  const { ledger } = partners;

  /** Copies who sells and who buys, because both files may change later. */
  async function writeParties(
    tx: TenantTx,
    d: DossierContext,
    document: DocumentRow,
    client: ClientRow,
  ) {
    const company = await tx.dossier.findFirstOrThrow({ where: { id: d.dossierId } });
    const owner = { tenantId: d.tenantId, dossierId: d.dossierId, documentId: document.id };
    const invoiced =
      document.correctsId &&
      (await tx.salesDocumentParty.findFirstOrThrow({
        where: { documentId: document.correctsId, role: 'BUYER' },
      }));
    const { id: _id, createdAt: _at, ...sameBuyer } = invoiced || { id: '', createdAt: d.now };
    await tx.salesDocumentParty.createMany({
      data: [
        {
          ...owner,
          role: 'SELLER',
          ...sellerOf(company),
        },
        {
          ...buyerOf(client),
          // An avoir names the client as the invoice did.
          ...sameBuyer,
          ...owner,
          role: 'BUYER',
        },
      ],
    });
  }

  /** What the paper must say besides the lines. Draft and legal snapshot become one here. */
  async function writeLegalFields(
    tx: TenantTx,
    d: DossierContext,
    document: DocumentRow,
    client: ClientRow,
    rules: LegalRuleset,
    reasons: ReadonlyMap<string, string>,
    {
      terms,
      stampDuty,
      approvals,
    }: {
      /** How it is paid, when that is known better than on the draft. */
      readonly terms: {
        readonly mode: $Enums.PaymentMode;
        readonly reference: string | null;
      } | null;
      readonly stampDuty: Money;
      readonly approvals: Approvals;
    },
  ) {
    const ttc = D(document.totalTtc);
    const isBill = document.type === 'FACTURE' || document.type === 'AVOIR';
    const company =
      document.type === 'BL'
        ? await tx.dossier.findFirstOrThrow({
            where: { id: d.dossierId },
            select: { blAuthorizationNo: true, blAuthorizationDate: true },
          })
        : null;
    for (const [tvaCode, exemptionReason] of document.type === 'AVOIR' ? [] : reasons) {
      await tx.salesDocumentTax.updateMany({
        where: { documentId: document.id, tvaCode },
        data: { exemptionReason },
      });
    }
    await tx.salesDocument.updateMany({
      where: { id: document.id, dossierId: d.dossierId },
      data: {
        issueDate: document.issueDate,
        dueDate: document.dueDate,
        rulesetId: rules.id,
        ...company,
        ...(terms && { paymentMode: terms.mode, paymentReference: terms.reference }),
        stampDuty: text4(stampDuty),
        netPayable: text4(owedOf(document).plus(stampDuty)),
        amountInWordsFr: isBill ? amountInWordsFr(text4(ttc)) : null,
        amountInWordsAr: isBill ? amountInWordsAr(text4(ttc)) : null,
        // Nobody fills in an avoir or a monthly invoice, so nothing can be missing there.
        customFields: await freezeCustomFields(tx, d, {
          ...printedFields(document, client.customFields),
          allowMissing: document.type === 'AVOIR' || document.invoiceKind === 'RECAPITULATIVE',
        }),
        belowMarginApprovedById: approvals.margin ?? null,
        creditOverrideById: approvals.credit ?? null,
      },
    });
  }

  /** Goods out, goods back in, or goods set aside. Lines learn their cost and their lots. */
  async function moveStock(tx: TenantTx, v: ValidationScope, document: DocumentRow) {
    const date = fromDbDate(document.issueDate);
    const place = (line: LineRow) => {
      const { productId, warehouseId } = line;
      if (!productId) throw new Error(`Line ${line.id} has no product to move`);
      if (!warehouseId) throw invalidField(`lines.${line.lineNo - 1}.warehouseId`, 'required');
      return {
        salesLineId: line.id,
        productId,
        warehouseId,
        quantity: line.quantity.toFixed(4),
        packagingId: line.packagingId,
        packagingQuantity: line.packagingId && line.packagingQuantity.toFixed(4),
        ...(line.salesLineLots.length > 0 && {
          lots: line.salesLineLots.map((lot) => ({
            lotId: lot.lotId,
            quantity: lot.quantity.toFixed(4),
          })),
        }),
      };
    };
    let moved: StockResult['lines'] = [];
    if (document.type === 'AVOIR') {
      const back = document.salesDocumentLines.filter(
        (line) => line.warehouseId && line.product?.kind === 'GOODS',
      );
      if (back.length > 0) {
        const issuers = await issuingLines(tx, back);
        const lines = back.map((line) => ({
          ...place(line),
          originalLineId: issuers.get(line.id) ?? '',
        }));
        moved = (await inventory.returnSale(tx, v, { salesDocumentId: document.id, date, lines }))
          .lines;
      }
    } else {
      const out = document.salesDocumentLines.filter((line) => leavesStock(document, line));
      if (out.length > 0) {
        const lines = out.map((line) => {
          const source = sourceOf(line);
          return {
            ...place(line),
            reservedLineId: source?.document.type === 'BC' ? source.id : null,
          };
        });
        moved = (await inventory.issueSale(tx, v, { salesDocumentId: document.id, date, lines }))
          .lines;
      }
    }
    await saveLots(tx, document, moved);
    if (document.type === 'BC') await reserve(tx, v, document, place);
    return new Map(moved.map((line) => [line.lineId, D(line.unitCost)]));
  }

  /** An order is accepted whatever the stock, so only what is there can be set aside. */
  async function reserve(
    tx: TenantTx,
    v: ValidationScope,
    order: DocumentRow,
    place: (line: LineRow) => Parameters<typeof inventory.reserve>[2][number],
  ) {
    const goods = order.salesDocumentLines.filter(
      (line) => line.product?.kind === 'GOODS' && line.warehouseId,
    );
    const lines: Parameters<typeof inventory.reserve>[2][number][] = [];
    for (const [warehouseId, inside] of Map.groupBy(goods, (line) => line.warehouseId ?? '')) {
      const productIds = [...new Set(inside.flatMap((line) => line.productId ?? []))];
      const available = await inventory.available(tx, v, { warehouseId, productIds });
      const left = new Map([...available].map(([id, quantity]) => [id, D(quantity)]));
      for (const line of inside) {
        const productId = line.productId ?? '';
        const free = left.get(productId) ?? ZERO;
        const quantity = min(free, D(line.quantity));
        if (quantity.lte(ZERO)) continue;
        left.set(productId, free.minus(quantity));
        const whole = quantity.eq(D(line.quantity));
        const { lots, ...rest } = place(line);
        lines.push({
          ...rest,
          quantity: text4(quantity),
          packagingQuantity: whole ? rest.packagingQuantity : null,
          ...(whole && lots && { lots }),
        });
      }
    }
    if (lines.length > 0) await inventory.reserve(tx, v, lines);
  }

  /** Taxes and debt. Returns the entry that a payment can settle. */
  async function postAccounts(
    tx: TenantTx,
    v: ValidationScope,
    document: DocumentRow,
    taxes: readonly TaxRow[],
    { number }: LegalNumber,
    rulesetId: string,
  ): Promise<string | null> {
    const date = fromDbDate(document.issueDate);
    const owed = owedOf(document);
    const customer = { partnerId: document.partnerId, side: 'CUSTOMER' } as const;
    if (document.type === 'BL') {
      await ledger.adjustExposure(tx, v, { ...customer, uninvoicedDeliveries: text4(owed) });
      return null;
    }
    if (document.type !== 'FACTURE' && document.type !== 'AVOIR') return null;

    const sign = document.type === 'AVOIR' ? -1 : 1;
    const points = goodsTaxPoints(
      taxes,
      document.salesDocumentLines.map((line) => {
        const source = sourceOf(line)?.document;
        const delivery = source?.type === 'BL' ? (source.deliveryDate ?? source.issueDate) : null;
        return {
          tvaCode: line.tvaCode,
          isService: line.product?.kind === 'SERVICE',
          ht: D(line.lineHt),
          deliveredOn: delivery ? fromDbDate(delivery) : date,
        };
      }),
    );
    const { isConsumer, ...partner } = await taxPartnerOf(tx, document);
    await fiscal.recordTax(
      tx,
      v,
      points.map((point) => ({
        kind: 'TVA_COLLECTED',
        source: 'SALES_DOCUMENT',
        sourceId: document.id,
        sourceLineKey: `${point.tvaCode}:${point.date}`,
        rulesetId,
        tvaCode: point.tvaCode,
        rate: text4(point.tvaRate),
        baseHt: text4(point.baseHt.times(sign)),
        taxAmount: text4(point.tvaAmount.times(sign)),
        taxPointDate: point.date,
        isWholesale: !isConsumer,
        document: { number, date },
        partner,
      })),
    );
    if (owed.eq(ZERO)) return null;
    const { entryId } = await ledger.post(tx, v, {
      ...customer,
      kind: document.type,
      amount: text4(owed.times(sign)),
      date,
      dueDate:
        document.dueDate && document.type === 'FACTURE' ? fromDbDate(document.dueDate) : null,
      reference: number,
      label: null,
      salesDocumentId: document.id,
    });
    return entryId;
  }

  /** Hashes the document as it now stands, then closes it for good. */
  async function seal(
    tx: TenantTx,
    v: ValidationScope,
    id: string,
    legal: LegalNumber,
    costs: { readonly cost: Money; readonly margin: Money } | null,
  ): Promise<DocumentRow> {
    const document = await requireDocument(tx, v.dossierId, id);
    const stamp = await audit.append(tx, v, {
      type: 'SALES_DOCUMENT',
      id,
      documentNumber: legal.number,
      payload: salesDocumentPayload(
        recordOf(document, { ...legal, validatedById: v.userId, validatedAt: v.now }),
      ),
    });
    return close(tx, v, document, legal, stamp, costs, v.userId);
  }

  /** From here on PostgreSQL refuses any change to what was hashed. */
  async function close(
    tx: TenantTx,
    v: ValidationScope,
    document: DocumentRow,
    legal: LegalNumber,
    { occurredAt, ...stamp }: ChainStamp,
    costs: { readonly cost: Money; readonly margin: Money } | null,
    validatedById: string | null,
  ): Promise<DocumentRow> {
    const isBill = document.type === 'FACTURE' || document.type === 'AVOIR';
    const closed = {
      ...legal,
      ...stamp,
      status: 'VALIDATED',
      validatedAt: occurredAt,
      validatedById,
      costTotal: costs && new Prisma.Decimal(text4(costs.cost)),
      marginTotal: costs && new Prisma.Decimal(text4(costs.margin)),
      fulfilmentStatus: isBill ? 'NOT_APPLICABLE' : 'OPEN',
      settlementStatus: owedOf(document).eq(ZERO) ? 'PAID' : 'UNPAID',
    } as const;
    await tx.salesDocument.updateMany({
      where: { id: document.id, dossierId: v.dossierId },
      data: closed,
    });
    return { ...document, ...closed };
  }

  /** The documents behind this one move on: delivered, invoiced or credited. */
  async function followSources(tx: TenantTx, v: ValidationScope, document: DocumentRow) {
    const customer = { partnerId: document.partnerId, side: 'CUSTOMER' } as const;
    if (document.type !== 'AVOIR') {
      await refreshFulfilment(
        tx,
        v,
        document.salesDocumentLinksAsTarget.map((link) => link.sourceId),
      );
      return;
    }
    const invoice = await requireDocument(tx, v.dossierId, document.correctsId ?? '');
    // Crates that came home on their own are on no avoir, so only the goods tell.
    const avoirs = await tx.salesDocument.aggregate({
      where: { dossierId: v.dossierId, correctsId: invoice.id, status: 'VALIDATED' },
      _sum: { totalTtc: true },
    });
    const isWhole = D(avoirs._sum.totalTtc ?? '0').gte(D(invoice.totalTtc));
    await tx.salesDocument.updateMany({
      where: { id: invoice.id, dossierId: v.dossierId },
      data: {
        creditedAmount: text4(D(invoice.creditedAmount).plus(owedOf(document))),
        cancellationStatus: isWhole ? 'CANCELLED' : 'PARTIALLY_CREDITED',
      },
    });
    const freed = freedDeliveries(document, invoice);
    if (freed.size > 0) {
      const deliveryIds = invoice.salesDocumentLines.flatMap((line) => {
        const source = sourceOf(line);
        return source && freed.has(source.id) ? [source.documentId] : [];
      });
      // The BLs are uninvoiced again already, so what comes back is the drop of taking them.
      const back = await exposureDrop(tx, v, [...new Set(deliveryIds)], freed);
      await ledger.adjustExposure(tx, v, { ...customer, uninvoicedDeliveries: text4(back) });
      await refreshFulfilment(tx, v, [...new Set(deliveryIds)]);
    }
  }

  /** The avoir pays what is still owed on its invoice. The rest stays the client's credit. */
  async function settleInvoice(
    tx: TenantTx,
    v: ValidationScope,
    avoir: DocumentRow,
    entryId: string,
  ) {
    const [debt] = await ledger.openItems(tx, v, {
      partnerId: avoir.partnerId,
      side: 'CUSTOMER',
      documentIds: [avoir.correctsId ?? ''],
    });
    if (!debt) return;
    const amount = min(D(debt.remaining), owedOf(avoir));
    await ledger.allocate(tx, v, {
      creditEntryId: entryId,
      date: fromDbDate(avoir.issueDate),
      to: [{ debitEntryId: debt.entryId, amount: text4(amount) }],
    });
  }

  async function announce(tx: TenantTx, v: ValidationScope, document: DocumentRow) {
    if (document.type !== 'FACTURE' && document.type !== 'AVOIR') return;
    const services = sum(document.salesDocumentTaxes.map((tax) => D(tax.serviceHt)));
    const label = document.type === 'FACTURE' ? 'Facture' : 'Avoir';
    await publishDomainEvent(tx, {
      tenantId: v.tenantId,
      dossierId: v.dossierId,
      type: 'sales.document.validated.v1',
      aggregateType: 'sales_document',
      aggregateId: document.id,
      payload: {
        date: fromDbDate(document.issueDate),
        number: document.number,
        label: `${label} ${document.number ?? ''} ${document.partner.legalName}`,
        partnerId: document.partnerId,
        partnerName: document.partner.legalName,
        documentType: document.type,
        avoirReason: document.avoirReason,
        dueDate: document.dueDate && fromDbDate(document.dueDate),
        goodsHt: text4(D(document.totalHt).minus(services)),
        servicesHt: text4(services),
        tva: document.totalTva.toFixed(4),
        packagingDeposit: document.packagingDepositTotal.toFixed(4),
        // Its parts, deposits included, add up to it.
        ttc: text4(owedOf(document)),
      },
    });
  }

  return {
    writeParties,
    writeLegalFields,
    moveStock,
    postAccounts,
    seal,
    close,
    followSources,
    settleInvoice,
    announce,
  };
}

/** Customer-defined fields that end up on paper: the document's, the client's, the products'. */
export const printedFields = (document: DocumentRow, client: unknown) => ({
  column: document.customFields,
  client,
  lines: document.salesDocumentLines.map((line) => ({
    lineNo: line.lineNo,
    product: line.product?.customFields,
  })),
});

/** The line that took each credited good out of stock: the BL's, or the invoice's own. */
async function issuingLines(
  tx: TenantTx,
  credited: readonly LineRow[],
): Promise<ReadonlyMap<string, string>> {
  const invoiced = new Map(credited.map((line) => [line.id, sourceOf(line)?.id ?? '']));
  const links = await tx.salesLineLink.findMany({
    where: {
      targetLineId: { in: [...invoiced.values()] },
      sourceLine: { document: { type: 'BL' } },
    },
    select: { targetLineId: true, sourceLineId: true },
  });
  const delivered = new Map(links.map((link) => [link.targetLineId, link.sourceLineId]));
  return new Map([...invoiced].map(([id, lineId]) => [id, delivered.get(lineId) ?? lineId]));
}

/** The lots that really moved. FEFO may have chosen them. */
async function saveLots(tx: TenantTx, document: DocumentRow, moved: StockResult['lines']) {
  const lines = moved.filter((line) => line.lots.length > 0);
  if (lines.length === 0) return;
  const chosen = new Set(
    document.salesDocumentLines.flatMap((line) =>
      line.salesLineLots
        .filter((lot) => lot.isManualChoice)
        .map((lot) => `${line.id}:${lot.lotId}`),
    ),
  );
  await tx.salesLineLot.deleteMany({ where: { lineId: { in: lines.map((line) => line.lineId) } } });
  await tx.salesLineLot.createMany({
    data: lines.flatMap((line) =>
      line.lots.map((lot) => ({
        tenantId: document.tenantId,
        dossierId: document.dossierId,
        lineId: line.lineId,
        lotId: lot.lotId,
        quantity: lot.quantity,
        isManualChoice: chosen.has(`${line.lineId}:${lot.lotId}`),
      })),
    ),
  });
}

/**
 * Writes on each line what it cost. An invoice takes the cost of its BL. An avoir gives the
 * cost back when the goods return, or when the sale is cancelled and will be invoiced again;
 * goods the client keeps or destroyed stay a cost.
 */
export async function freezeCosts(
  { inventory }: Pick<SalesDeps, 'inventory'>,
  tx: TenantTx,
  d: DossierContext,
  document: DocumentRow,
  moved: ReadonlyMap<string, Money>,
): Promise<{ cost: Money; margin: Money } | null> {
  if (document.type === 'DEVIS' || document.type === 'BC') return null;
  const inheritedFrom = (line: LineRow) => {
    const source = sourceOf(line);
    const inherits =
      document.type === 'FACTURE'
        ? source?.document.type === 'BL'
        : document.type === 'AVOIR' && document.avoirReason === 'CANCELLATION';
    return inherits && line.product?.kind === 'GOODS' ? source : null;
  };
  // Goods from a van are costed after their BL was closed, so only stock knows.
  const late = document.salesDocumentLines.flatMap((line) => {
    const source = moved.has(line.id) ? null : inheritedFrom(line);
    return source && !source.unitCost ? [source.id] : [];
  });
  const lateCosts = late.length > 0 ? await inventory.saleCosts(tx, d, late) : new Map();
  const costs = document.salesDocumentLines.flatMap((line) => {
    const source = inheritedFrom(line);
    const known = source && (source.unitCost ?? lateCosts.get(source.id));
    const cost = moved.get(line.id) ?? (known ? D(known) : null);
    return cost ? [{ line, cost }] : [];
  });
  if (costs.length > 0) {
    const values = costs.map(
      ({ line, cost }) => Prisma.sql`(${line.id}::uuid, ${text4(cost)}::numeric)`,
    );
    await tx.$executeRaw`
      UPDATE sales_document_lines l SET unit_cost = c.cost
        FROM (VALUES ${Prisma.join(values)}) AS c (id, cost)
       WHERE l.tenant_id = ${document.tenantId}::uuid AND l.id = c.id`;
  }
  // Goods sold from a van are costed later. A margin without them would look too good.
  const isKnown = (line: LineRow) =>
    line.product?.kind !== 'GOODS' || costs.some((found) => found.line.id === line.id);
  if (document.type !== 'AVOIR' && !document.salesDocumentLines.every(isKnown)) return null;
  const cost = sum(
    costs.map(({ line, cost: unit }) => unit.times(D(line.quantity)).toDecimalPlaces(4)),
  );
  return { cost, margin: D(document.totalHt).minus(cost) };
}

/** BL lines that a cancelled invoice leaves to be invoiced again, with the quantity. */
function freedDeliveries(avoir: DocumentRow, invoice: DocumentRow): Map<string, Money> {
  const freed = new Map<string, Money>();
  if (avoir.avoirReason !== 'CANCELLATION') return freed;
  for (const line of avoir.salesDocumentLines) {
    if (line.warehouseId) continue;
    const invoiced = invoice.salesDocumentLines.find((l) => l.id === sourceOf(line)?.id);
    const delivery = invoiced && sourceOf(invoiced);
    if (delivery?.document.type !== 'BL') continue;
    freed.set(delivery.id, (freed.get(delivery.id) ?? ZERO).plus(D(line.quantity)));
  }
  return freed;
}

async function refreshFulfilment(tx: TenantTx, d: DossierContext, documentIds: readonly string[]) {
  const documents = await findDocuments(tx, d.dossierId, documentIds);
  const used = await usedQuantities(
    tx,
    d,
    documents.flatMap((document) => document.salesDocumentLines.map((line) => line.id)),
  );
  for (const document of documents) {
    const fulfilmentStatus = fulfilmentOf(
      document.type,
      document.salesDocumentLines.map((line) => ({
        quantity: D(line.quantity),
        used: used.get(line.id) ?? ZERO,
      })),
    );
    if (fulfilmentStatus === document.fulfilmentStatus) continue;
    await tx.salesDocument.updateMany({
      where: { id: document.id, dossierId: d.dossierId },
      data: { fulfilmentStatus },
    });
  }
}
