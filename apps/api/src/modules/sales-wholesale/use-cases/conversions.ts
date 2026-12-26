import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type DossierContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { addDays, fromDbDate, monthOf, monthRange, toDbDate } from '../domain/calendar.js';
import { invalidField } from '../domain/errors.js';
import { D, round2, sum, text4, ZERO, type Money } from '../domain/money.js';
import { requireClient } from '../repository/clients.js';
import {
  findDocuments,
  newIds,
  requireDocument,
  usedQuantities,
  type DocumentRow,
  type LineRow,
} from '../repository/documents.js';
import type { SalesDeps } from '../ports.js';
import {
  baseQuantity,
  headerFrom,
  requireStep,
  type DraftHeader,
  type DraftLine,
  type draftingUseCases,
} from './drafting.js';
import { createEmptyDraft } from './drafts.js';

interface Pick {
  readonly source: DocumentRow;
  readonly line: LineRow;
  /** In the unit of the source line. */
  readonly quantity: string;
}

const factorOf = (line: LineRow): Money => D(line.quantity).div(D(line.packagingQuantity));

/** What is left of each line, in its own unit. Lines that are used up are left out. */
async function remainingPicks(
  tx: TenantTx,
  d: DossierContext,
  sources: readonly DocumentRow[],
): Promise<Pick[]> {
  const lines = sources.flatMap((source) =>
    source.salesDocumentLines.map((line) => ({ source, line })),
  );
  const used = await usedQuantities(
    tx,
    d,
    lines.map(({ line }) => line.id),
  );
  return lines.flatMap(({ source, line }) => {
    const left = D(line.quantity).minus(used.get(line.id) ?? ZERO);
    return left.gt(ZERO) ? [{ source, line, quantity: text4(left.div(factorOf(line))) }] : [];
  });
}

/** A discount on the whole document follows its lines, in proportion when only some come. */
function discountOf(source: DocumentRow, picks: readonly Pick[]): DraftHeader['discount'] {
  if (D(source.globalDiscountRate).gt(ZERO)) return { rate: source.globalDiscountRate.toFixed(4) };
  const net = (line: LineRow) => D(line.lineHt).plus(D(line.globalDiscountShare));
  const whole = sum(source.salesDocumentLines.map(net));
  if (whole.eq(ZERO)) return undefined;
  const taken = sum(
    picks.map(({ line, quantity }) => net(line).times(D(quantity)).div(D(line.packagingQuantity))),
  );
  const amount = round2(D(source.globalDiscountAmount).times(taken).div(whole));
  return amount.gt(ZERO) ? { amount: text4(amount) } : undefined;
}

/** Each BL keeps its own discount, on its own lines: the client owes what was delivered. */
const deliveredDiscount = (picks: readonly Pick[]): DraftHeader['discount'] => ({
  // The lines of the draft follow the picks, numbered from 1.
  shares: new Map(
    picks.map(({ line, quantity }, index) => [
      index + 1,
      round2(D(line.globalDiscountShare).times(D(quantity)).div(D(line.packagingQuantity))),
    ]),
  ),
});

async function linesFrom(tx: TenantTx, picks: readonly Pick[]): Promise<DraftLine[]> {
  const ids = await newIds(tx, picks.length);
  const idOf = new Map(picks.map((pick, index) => [pick.line.id, ids[index]]));
  return picks.map(({ line, quantity }, index): DraftLine => {
    const id = ids[index];
    if (!id) throw new Error('One id was made for every line');
    const whole = D(quantity).eq(D(line.packagingQuantity));
    return {
      id,
      productId: line.productId,
      packagingId: line.packagingId,
      warehouseId: line.warehouseId,
      description: line.description,
      descriptionAr: line.descriptionAr,
      packagingLabel: line.packagingLabel,
      packagingQuantity: text4(D(quantity)),
      quantity: whole
        ? line.quantity.toFixed(4)
        : baseQuantity(quantity, factorOf(line).toFixed(8), 'lines'),
      unitPriceHt: line.unitPriceHt.toFixed(4),
      priceListItemId: line.priceListItemId,
      discountRate: line.discountRate.toFixed(4),
      isFreeGoods: line.isFreeGoods,
      promotionId: line.promotionId,
      freeForLineId: (line.freeForLineId && idOf.get(line.freeForLineId)) ?? null,
      tvaCode: line.tvaCode,
      isService: line.product?.kind === 'SERVICE',
      sourceLineId: line.id,
      // The lots are chosen when the goods leave.
      lots: [],
    };
  });
}

export function conversionUseCases(deps: SalesDeps, drafting: ReturnType<typeof draftingUseCases>) {
  const { fiscal, inventory, audit } = deps;

  /** Every validated BL of a client in a month, with what is not invoiced yet. */
  async function deliveriesOf(
    tx: TenantTx,
    d: DossierContext,
    month: string,
    where: { readonly clientId?: string | undefined; readonly ids?: readonly string[] | undefined },
  ): Promise<DocumentRow[]> {
    const { from, to } = monthRange(month);
    const rows = await tx.salesDocument.findMany({
      where: {
        dossierId: d.dossierId,
        type: 'BL',
        status: 'VALIDATED',
        fulfilmentStatus: { in: ['OPEN', 'PARTIAL'] },
        deliveryDate: { gte: toDbDate(from), lte: toDbDate(to) },
        ...(where.clientId && { partnerId: where.clientId }),
        ...(where.ids && { id: { in: [...where.ids] } }),
      },
      select: { id: true },
    });
    const documents = await findDocuments(
      tx,
      d.dossierId,
      rows.map((row) => row.id),
    );
    return documents.sort(
      (a, b) =>
        a.issueDate.getTime() - b.issueDate.getTime() ||
        Number((a.numberValue ?? 0n) - (b.numberValue ?? 0n)),
    );
  }

  return {
    async convert(
      tx: TenantTx,
      d: DossierContext,
      id: string,
      input: z.output<typeof api.salesDocuments.convert.body>,
    ): Promise<string> {
      const source = await requireDocument(tx, d.dossierId, id);
      requireStep(source, input.to);
      if (source.fulfilmentStatus === 'CLOSED') {
        throw new AppError('resource.invalid_state', { params: { state: 'CLOSED' } });
      }
      const remaining = await remainingPicks(tx, d, [source]);
      const picks = input.lines
        ? input.lines.map((wanted, index) => {
            const pick = remaining.find(({ line }) => line.id === wanted.lineId);
            if (!pick) throw invalidField(`lines.${index}.lineId`, 'nothing_left');
            if (D(wanted.quantity).gt(D(pick.quantity))) {
              throw new AppError('sales.quantity_exceeds_source', {
                params: { lineNo: pick.line.lineNo, remaining: pick.quantity },
              });
            }
            return { ...pick, quantity: wanted.quantity };
          })
        : remaining;
      if (picks.length === 0) throw new AppError('sales.document_empty');
      const client = await requireClient(tx, d.dossierId, source.partnerId);
      const header = {
        ...headerFrom(d, input.to, source, client),
        discount: discountOf(source, picks),
      };
      const rules = await fiscal.rulesetOn(tx, header.issueDate);
      const draftId = await createEmptyDraft(tx, d, header);
      await drafting.write(tx, d, draftId, header, await linesFrom(tx, picks), [source], rules);
      return draftId;
    },

    /** The rest of an order will not be delivered. What was reserved for it is free again. */
    async close(tx: TenantTx, ctx: TenantContext, id: string, reason: string): Promise<void> {
      const d = inDossier(ctx);
      const v = await audit.begin(tx, d);
      const order = await requireDocument(tx, d.dossierId, id);
      const isOpen = order.fulfilmentStatus === 'OPEN' || order.fulfilmentStatus === 'PARTIAL';
      if (order.type !== 'BC' || order.status !== 'VALIDATED' || !isOpen) {
        throw new AppError('resource.invalid_state', { params: { state: order.fulfilmentStatus } });
      }
      await inventory.release(
        tx,
        v,
        order.salesDocumentLines.map((line) => line.id),
      );
      await tx.salesDocument.updateMany({
        where: { id, dossierId: d.dossierId },
        data: { fulfilmentStatus: 'CLOSED' },
      });
      await recordAudit(tx, ctx, {
        action: 'sales.order.closed',
        entityType: 'sales_document',
        entityId: id,
        reason,
        after: { number: order.number },
      });
    },

    async recapCandidates(
      tx: TenantTx,
      d: DossierContext,
      query: { readonly month: string; readonly clientId?: string | undefined },
    ) {
      const deliveries = await deliveriesOf(tx, d, query.month, { clientId: query.clientId });
      const accounts = await tx.customerAccount.findMany({
        where: {
          dossierId: d.dossierId,
          partnerId: { in: deliveries.map((delivery) => delivery.partnerId) },
        },
        select: { partnerId: true, isRegular: true },
      });
      const regular = new Set(accounts.filter((a) => a.isRegular).map((a) => a.partnerId));
      return {
        items: [...Map.groupBy(deliveries, (delivery) => delivery.partnerId)].map(
          ([clientId, rows]) => ({
            clientId,
            clientName: rows[0]?.partner.legalName ?? '',
            clientNameAr: rows[0]?.partner.legalNameAr ?? null,
            isRegular: regular.has(clientId),
            totalTtc: text4(sum(rows.map((row) => D(row.totalTtc)))),
            deliveries: rows.map((row) => ({
              id: row.id,
              number: row.number ?? '',
              issueDate: fromDbDate(row.issueDate),
              totalTtc: row.totalTtc.toFixed(4),
            })),
          }),
        ),
      };
    },

    /** Facture Récapitulative: decree 05-468, articles 14 to 17. */
    async recap(
      tx: TenantTx,
      d: DossierContext,
      input: z.output<typeof api.salesDocuments.recap.body>,
    ): Promise<string> {
      const client = await requireClient(tx, d.dossierId, input.clientId);
      if (!client.account.isRegular) throw invalidField('clientId', 'not_regular');
      if (input.month >= monthOf(d.fiscalDate)) throw new AppError('sales.recap_month_open');
      await requireAuthorisation(tx, d);
      const sources = await deliveriesOf(tx, d, input.month, {
        clientId: client.id,
        ids: input.deliveryIds,
      });
      if (input.deliveryIds && sources.length !== new Set(input.deliveryIds).size) {
        throw invalidField('deliveryIds', 'not_to_invoice');
      }
      const picks = await remainingPicks(tx, d, sources);
      const [first] = sources;
      if (!first || picks.length === 0) throw new AppError('sales.recap_nothing_to_invoice');
      const { from, to } = monthRange(input.month);
      const header: DraftHeader = {
        ...headerFrom(d, 'FACTURE', first, client),
        invoiceKind: 'RECAPITULATIVE',
        dueDate: addDays(d.fiscalDate, client.account.paymentTermDays),
        // Each line was delivered with its own BL.
        deliveryDate: null,
        periodStart: from,
        periodEnd: to,
        // BLs of several people go to the one who follows the client.
        salesRepId: sources.every((source) => source.salesRepId === first.salesRepId)
          ? first.salesRepId
          : client.account.salesRepId,
        paymentMode: 'ON_CREDIT',
        discount: deliveredDiscount(picks),
        customFields: {},
        customerOrderRef: null,
        deliveryAddress: null,
        vehiclePlate: null,
        driverName: null,
        driverIdNumber: null,
        notes: null,
        internalNotes: null,
      };
      const rules = await fiscal.rulesetOn(tx, header.issueDate);
      const draftId = await createEmptyDraft(tx, d, header);
      await drafting.write(tx, d, draftId, header, await linesFrom(tx, picks), sources, rules);
      return draftId;
    },
  };
}

/** A BL may stand in for an invoice only under an authorisation of the commerce office. */
export async function requireAuthorisation(tx: TenantTx, d: DossierContext): Promise<void> {
  const company = await tx.dossier.findFirstOrThrow({
    where: { id: d.dossierId },
    select: { blAuthorizationNo: true, blAuthorizationDate: true },
  });
  if (!company.blAuthorizationNo || !company.blAuthorizationDate) {
    throw new AppError('sales.bl_authorization_missing');
  }
}
