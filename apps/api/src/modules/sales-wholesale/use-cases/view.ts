import type { api } from '@zaki/contracts';
import { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  decodeCursor,
  encodeCursor,
  inDossier,
  type DossierContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { readCustomFields } from '../../custom-fields/index.js';
import { fromDbDate, fromNullableDate, toDbDate } from '../domain/calendar.js';
import { exposureView } from '../domain/credit.js';
import { D, owedOf, round2, sum, text4, ZERO, type Money } from '../domain/money.js';
import { requireClient, termsOf, type ClientRow } from '../repository/clients.js';
import {
  listDocuments,
  relatedDocuments,
  requireDocument,
  usedQuantities,
  type DocumentRow,
  type SummaryRow,
} from '../repository/documents.js';
import type { SalesDeps } from '../ports.js';
import { prepaymentsOf } from './prepayments.js';
import { assessment, isNewSale, leavesStock, sourceOf, type LineCost } from './assess.js';

type View = z.input<typeof api.salesDocument>;
type SummaryView = z.input<typeof api.salesDocumentSummary>;
type LineView = View['lines'][number];
type Warning = LineView['warnings'][number];
type Blocker = View['blockers'][number];
type Query = z.output<typeof api.salesDocuments.list.query>;

const documentCursor = z.tuple([z.iso.date(), z.uuid()]);

const toSummary = (row: SummaryRow): SummaryView => ({
  id: row.id,
  type: row.type,
  status: row.status,
  number: row.number,
  draftRef: row.draftRef,
  invoiceKind: row.invoiceKind,
  avoirKind: row.avoirKind,
  issueDate: fromDbDate(row.issueDate),
  dueDate: fromNullableDate(row.dueDate),
  clientId: row.partnerId,
  clientCode: row.partner.code,
  clientName: row.partner.legalName,
  clientNameAr: row.partner.legalNameAr,
  channel: row.channel,
  totalHt: row.totalHt.toFixed(4),
  totalTtc: row.totalTtc.toFixed(4),
  owedAmount: text4(owedOf(row)),
  settledAmount: row.settledAmount.toFixed(4),
  creditedAmount: row.creditedAmount.toFixed(4),
  settlementStatus: row.settlementStatus,
  cancellationStatus: row.cancellationStatus,
  fulfilmentStatus: row.fulfilmentStatus,
  version: row.version,
});

/** The document a line delivers, invoices or credits. */
function originOf(line: DocumentRow['salesDocumentLines'][number]): LineView['source'] {
  const document = sourceOf(line)?.document;
  return document
    ? { type: document.type, number: document.number, issueDate: fromDbDate(document.issueDate) }
    : null;
}

export function viewUseCases(deps: SalesDeps) {
  const { inventory, fiscal, deposits, partners } = deps;
  const assess = assessment(deps);

  /** Lines that would take more than is free in their depot. */
  async function shortLines(tx: TenantTx, d: DossierContext, document: DocumentRow) {
    const out = document.salesDocumentLines.filter(
      (line) => line.warehouseId && leavesStock(document, line),
    );
    const short = new Set<string>();
    for (const [warehouseId, lines] of Map.groupBy(out, (line) => line.warehouseId ?? '')) {
      const productIds = [...new Set(lines.flatMap((line) => line.productId ?? []))];
      const available = await inventory.available(tx, d, { warehouseId, productIds });
      for (const [productId, wanted] of Map.groupBy(lines, (line) => line.productId ?? '')) {
        // What was set aside for the order behind this BL is meant for it.
        const quantity = sum(
          wanted
            .filter((line) => sourceOf(line)?.document.type !== 'BC')
            .map((line) => D(line.quantity)),
        );
        if (quantity.gt(D(available.get(productId) ?? '0'))) {
          for (const line of wanted) short.add(line.id);
        }
      }
    }
    return short;
  }

  async function blockersOf(
    tx: TenantTx,
    d: DossierContext,
    document: DocumentRow,
    client: ClientRow,
  ): Promise<Blocker[]> {
    const blockers: Blocker[] = [];
    if (document.salesDocumentLines.length === 0) blockers.push('NO_LINES');
    if (document.type !== 'AVOIR') {
      if (isNewSale(document) && client.account.isBlocked) blockers.push('CLIENT_BLOCKED');
      const { missing, unverified } = await assess.identity(tx, d, document, client);
      if (missing.length > 0) blockers.push('CLIENT_IDENTITY_INCOMPLETE');
      if (unverified) blockers.push('CLIENT_UNVERIFIED');
      if (!(await hasRuleset(tx, document))) blockers.push('RULESET_MISSING');
      if (document.invoiceKind === 'RECAPITULATIVE') {
        const company = await tx.dossier.findFirstOrThrow({
          where: { id: d.dossierId },
          select: { blAuthorizationNo: true, blAuthorizationDate: true },
        });
        if (!company.blAuthorizationNo || !company.blAuthorizationDate) {
          blockers.push('BL_AUTHORIZATION_MISSING');
        }
      }
    }
    return blockers;
  }

  async function hasRuleset(tx: TenantTx, document: DocumentRow): Promise<boolean> {
    try {
      await fiscal.rulesetOn(tx, fromDbDate(document.issueDate));
      return true;
    } catch (error) {
      if (error instanceof AppError && error.code === 'fiscal.ruleset_missing') return false;
      throw error;
    }
  }

  async function creditOf(
    tx: TenantTx,
    d: DossierContext,
    document: DocumentRow,
    client: ClientRow,
  ): Promise<View['credit']> {
    if (document.type === 'AVOIR') return null;
    const credit = await assess.credit(tx, d, document, client, ZERO);
    return {
      before: exposureView(credit.balance, termsOf(client.account)),
      exposureAfter: text4(credit.after),
      isExceeded: credit.isExceeded,
      policy: credit.policy,
      clientIsBlocked: client.account.isBlocked,
      hasOverdue: credit.hasOverdue,
    };
  }

  function lineView(
    document: DocumentRow,
    line: DocumentRow['salesDocumentLines'][number],
    facts: {
      readonly used: Money;
      readonly cost: LineCost | undefined;
      readonly isShort: boolean;
      readonly isOverridden: boolean;
      readonly showsCost: boolean;
    },
  ): LineView {
    const quantity = D(line.quantity);
    const status = facts.cost?.margin.status;
    const warnings: Warning[] = [];
    if (document.status === 'DRAFT' && document.type !== 'AVOIR') {
      if (status === 'BELOW_MINIMUM') warnings.push('MARGIN_BELOW_MINIMUM');
      if (status === 'BELOW_COST') warnings.push('BELOW_COST');
      if (facts.isShort) warnings.push('STOCK_SHORT');
      if (
        line.salesLineLots.some(({ lot }) => lot.expiryDate && lot.expiryDate < document.issueDate)
      ) {
        warnings.push('LOT_EXPIRED');
      }
      if (facts.isOverridden) warnings.push('PRICE_OVERRIDDEN');
    }
    return {
      id: line.id,
      lineNo: line.lineNo,
      productId: line.productId,
      sku: line.product?.sku ?? null,
      packagingId: line.packagingId,
      packagingLabel: line.packagingLabel,
      packagingLabelAr: line.packaging?.nameAr ?? null,
      description: line.description,
      descriptionAr: line.descriptionAr,
      quantity: line.packagingQuantity.toFixed(4),
      unitFactor: quantity.div(D(line.packagingQuantity)).toDecimalPlaces(8).toFixed(),
      baseQuantity: line.quantity.toFixed(4),
      unitPriceHt: line.unitPriceHt.toFixed(4),
      discountRate: line.discountRate.toFixed(4),
      discountAmount: line.discountAmount.toFixed(4),
      globalDiscountShare: line.globalDiscountShare.toFixed(4),
      isFreeGoods: line.isFreeGoods,
      promotionId: line.promotionId,
      tvaCode: line.tvaCode,
      tvaRate: line.tvaRate.toFixed(4),
      lineHt: line.lineHt.toFixed(4),
      sourceLineId: sourceOf(line)?.id ?? null,
      source: originOf(line),
      remainingQuantity: text4(quantity.minus(facts.used)),
      warehouseId: line.warehouseId,
      lots: line.salesLineLots.map(({ lotId, lot, quantity: taken }) => ({
        lotId,
        lotNumber: lot.lotNumber,
        expiryDate: fromNullableDate(lot.expiryDate),
        quantity: taken.toFixed(4),
      })),
      warnings,
      ...(facts.showsCost && {
        unitCost: facts.cost?.unitCost ? text4(facts.cost.unitCost) : null,
        marginRate: facts.cost?.margin.rate ? text4(facts.cost.margin.rate) : null,
      }),
    };
  }

  /** Frozen totals, or for a draft what they would be today. */
  function resultOf(document: DocumentRow, costs: ReadonlyMap<string, LineCost>) {
    if (document.status === 'VALIDATED') {
      return {
        costTotal: document.costTotal && text4(round2(D(document.costTotal))),
        marginTotal: document.marginTotal && text4(round2(D(document.marginTotal))),
      };
    }
    const goods = document.salesDocumentLines.filter((line) => line.product?.kind === 'GOODS');
    const known = goods.flatMap((line) => {
      const unit = costs.get(line.id)?.unitCost;
      return unit ? [unit.times(D(line.quantity))] : [];
    });
    // An avoir says only what comes back.
    if (document.type !== 'AVOIR' && known.length < goods.length)
      return { costTotal: null, marginTotal: null };
    const cost = round2(sum(known));
    return { costTotal: text4(cost), marginTotal: text4(D(document.totalHt).minus(cost)) };
  }

  return {
    async list(tx: TenantTx, ctx: TenantContext, query: Query) {
      const { cursor, overdue, ...filter } = query;
      const d = inDossier(ctx);
      const rows = await listDocuments(tx, d.dossierId, {
        ...filter,
        after: cursor === undefined ? undefined : decodeCursor(documentCursor, cursor),
        dueBefore: overdue && toDbDate(d.fiscalDate),
      });
      const page = rows.slice(0, filter.limit);
      const last = page.at(-1);
      return {
        items: page.map(toSummary),
        nextCursor:
          last && rows.length > filter.limit
            ? encodeCursor([fromDbDate(last.issueDate), last.id])
            : null,
      };
    },

    /** The document as the screen shows it, with every figure worked out here. */
    async document(tx: TenantTx, ctx: TenantContext, id: string): Promise<View> {
      const d = inDossier(ctx);
      const row = await requireDocument(tx, d.dossierId, id);
      const isDraft = row.status === 'DRAFT';
      const showsCost = ctx.can('inventory.cost.read');
      const client = await requireClient(tx, d.dossierId, row.partnerId);
      const costs =
        isDraft || showsCost ? await assess.costs(tx, d, row) : new Map<string, LineCost>();
      const used =
        row.status === 'VALIDATED'
          ? await usedQuantities(
              tx,
              d,
              row.salesDocumentLines.map((line) => line.id),
            )
          : new Map<string, Money>();
      const short = isDraft ? await shortLines(tx, d, row) : new Set<string>();
      const changed =
        isDraft && row.type !== 'AVOIR' ? (await assess.prices(tx, d, row)).changed : [];
      const overridden = new Set(changed.map((line) => line.lineNo));
      const related = await relatedDocuments(tx, d, id);

      return {
        ...toSummary(row),
        validUntil: fromNullableDate(row.validUntil),
        deliveryDate: fromNullableDate(row.deliveryDate),
        periodStart: fromNullableDate(row.periodStart),
        periodEnd: fromNullableDate(row.periodEnd),
        avoirReason: row.avoirReason,
        correctsId: row.correctsId,
        warehouseId: row.warehouseId,
        paymentTerms: row.paymentMode,
        globalDiscountRate: row.globalDiscountRate.toFixed(4),
        salesRepId: row.salesRepId,
        customFields: readCustomFields(row.customFields),
        customerOrderRef: row.customerOrderRef,
        deliveryAddress: row.deliveryAddress,
        vehiclePlate: row.vehiclePlate,
        driverName: row.driverName,
        driverIdNumber: row.driverIdNumber,
        notes: row.notes,
        internalNotes: row.internalNotes,
        lines: row.salesDocumentLines.map((line) =>
          lineView(row, line, {
            used: used.get(line.id) ?? ZERO,
            cost: costs.get(line.id),
            isShort: short.has(line.id),
            isOverridden: overridden.has(line.lineNo),
            showsCost,
          }),
        ),
        taxes: row.salesDocumentTaxes.map((tax) => ({
          tvaCode: tax.tvaCode,
          tvaRate: tax.tvaRate.toFixed(4),
          baseHt: tax.baseHt.toFixed(4),
          tvaAmount: tax.tvaAmount.toFixed(4),
          exemptionReason: tax.exemptionReason,
        })),
        totals: {
          grossHt: row.grossHt.toFixed(4),
          lineDiscount: row.lineDiscountTotal.toFixed(4),
          globalDiscount: row.globalDiscountAmount.toFixed(4),
          ht: row.totalHt.toFixed(4),
          tva: row.totalTva.toFixed(4),
          ttc: row.totalTtc.toFixed(4),
          stampDuty: row.stampDuty.toFixed(4),
          netPayable: row.netPayable.toFixed(4),
        },
        prepayments: (await prepaymentsOf(tx, d, partners.ledger, row)).map((item) => ({
          number: item.number,
          date: item.date,
          amount: text4(item.amount),
          stampDuty: text4(item.stampDuty),
        })),
        packagingDeposits: [...((await deposits.read(tx, [id])).get(id) ?? [])],
        packagingDepositsTyped: row.packagingDepositsTyped,
        packagingDepositTotal: row.packagingDepositTotal.toFixed(4),
        amountInWords:
          row.amountInWordsFr && row.amountInWordsAr
            ? { fr: row.amountInWordsFr, ar: row.amountInWordsAr }
            : null,
        chain: related.map((step) => ({
          id: step.id,
          type: step.type,
          status: step.status,
          number: step.number,
          draftRef: step.draft_ref,
          issueDate: fromDbDate(step.issue_date),
          totalTtc: text4(D(step.total_ttc)),
          isCurrent: step.id === id,
        })),
        credit: isDraft ? await creditOf(tx, d, row, client) : null,
        blockers: isDraft ? await blockersOf(tx, d, row, client) : [],
        ...(showsCost && resultOf(row, costs)),
        integrity:
          row.sequenceNo !== null && row.recordHash
            ? { sequenceNo: row.sequenceNo.toString(), recordHash: row.recordHash }
            : null,
        createdBy: row.createdBy?.fullName ?? null,
        validatedBy: row.validatedBy?.fullName ?? null,
        validatedAt: row.validatedAt?.toISOString() ?? null,
      };
    },
  };
}
