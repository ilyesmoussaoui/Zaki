import { isOpen, type api } from '@zaki/contracts';
import {
  amountInWordsAr,
  amountInWordsFr,
  salesDocumentPayload,
  type LegalRuleset,
} from '@zaki/fiscal-engine';
import type { z } from 'zod';
import { recordAudit, Prisma, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type DossierContext,
  type TenantContext,
  type ValidationScope,
} from '../../../platform/kernel/index.js';
import { publishDomainEvent } from '../../../platform/outbox/index.js';
import type { LegalNumber } from '../../fiscal-dz/index.js';
import type { StockResult } from '../../inventory/index.js';
import { addDays, daysBetween, fromDbDate, monthOf, toDbDate } from '../domain/calendar.js';
import { invalidField } from '../domain/errors.js';
import { fulfilmentOf, isAmountCorrection } from '../domain/flow.js';
import { D, min, sum, text4, ZERO, type Money } from '../domain/money.js';
import { priceFacts } from '../domain/pricing.js';
import { goodsTaxPoints } from '../domain/tax.js';
import { computeTotals, type TaxRow } from '../domain/totals.js';
import { requireClient, type ClientRow } from '../repository/clients.js';
import {
  findDocuments,
  requireDocument,
  takeDraft,
  usedQuantities,
  type DocumentRow,
  type LineRow,
} from '../repository/documents.js';
import type { CollectResult, SalesDeps } from '../ports.js';
import { allowOrRefuse } from './approval.js';
import { assessment, exposureDrop, isNewSale, leavesStock, sourceOf } from './assess.js';
import { requireAuthorisation } from './conversions.js';
import { creditOrRefuse, earlierCredits, invoiceLines } from './credit-notes.js';
import { planPayment, type PlannedPayment } from './payment.js';
import { recordOf } from './record.js';
import { taxPartnerOf } from './settlement.js';

type Body = z.output<typeof api.salesDocuments.validate.body>;

const isDerived = (document: Pick<DocumentRow, 'type' | 'invoiceKind'>) =>
  document.type === 'AVOIR' || document.invoiceKind === 'RECAPITULATIVE';

/** F9: takes the number, moves the stock, records debt, taxes and proof, all or nothing. */
export function validationUseCases(deps: SalesDeps) {
  const { partners, catalog, inventory, fiscal, audit, quota, settlement } = deps;
  const { ledger } = partners;
  const assess = assessment(deps);

  // 1. Is the document still what the user saw? ------------------------------------------------

  /** Works the amounts out again. A draft made before a rate changed must be looked at again. */
  async function requireSameTotals(
    tx: TenantTx,
    d: DossierContext,
    document: DocumentRow,
    rules: LegalRuleset,
    expected: string,
  ): Promise<readonly TaxRow[]> {
    const computed =
      document.type === 'AVOIR'
        ? await creditTotals(tx, d, document)
        : computeTotals(
            rules,
            document.salesDocumentLines.map((line) => ({
              lineNo: line.lineNo,
              packagingQuantity: line.packagingQuantity,
              unitPriceHt: line.unitPriceHt,
              discountRate: line.discountRate,
              isFreeGoods: line.isFreeGoods,
              tvaCode: line.tvaCode,
              isService: line.product?.kind === 'SERVICE',
            })),
            D(document.globalDiscountRate).gt(ZERO)
              ? { rate: document.globalDiscountRate }
              : { amount: document.globalDiscountAmount },
          );
    const rows = 'rows' in computed ? computed.rows : computed.taxes;
    const stored = document.salesDocumentTaxes;
    const isSame =
      D(expected).eq(computed.ttc) &&
      D(document.totalTtc).eq(computed.ttc) &&
      rows.length === stored.length &&
      rows.every((row) =>
        stored.some(
          (tax) =>
            tax.tvaCode === row.tvaCode &&
            row.tvaRate.eq(D(tax.tvaRate)) &&
            row.baseHt.eq(D(tax.baseHt)) &&
            row.tvaAmount.eq(D(tax.tvaAmount)) &&
            row.serviceTva.eq(D(tax.serviceTva)),
        ),
      ) &&
      computed.lines.every((line, index) =>
        line.ht.eq(D(document.salesDocumentLines[index]?.lineHt ?? '-1')),
      );
    if (!isSame) {
      throw new AppError('sales.total_changed', {
        params: { expected: text4(D(expected)), actual: text4(computed.ttc) },
      });
    }
    return rows;
  }

  /** Another avoir may have been validated since this one was drafted. */
  async function creditTotals(tx: TenantTx, d: DossierContext, document: DocumentRow) {
    const invoice = await requireDocument(tx, d.dossierId, document.correctsId ?? '');
    const correction = isAmountCorrection(document.avoirReason);
    return creditOrRefuse(
      invoiceLines(invoice),
      await earlierCredits(tx, d, invoice.id),
      document.salesDocumentLines.map((line) => {
        const lineId = sourceOf(line)?.id ?? '';
        return correction
          ? { lineId, amountHt: D(line.lineHt) }
          : { lineId, quantity: D(line.quantity) };
      }),
    );
  }

  // 2. May it be validated? ---------------------------------------------------------------------

  async function requireSources(tx: TenantTx, d: DossierContext, document: DocumentRow) {
    const wanted = new Map<string, Money>();
    const lines = document.salesDocumentLines.flatMap((line) =>
      line.salesLineLinksAsTargetLine.map((link) => ({ line, link })),
    );
    const used = await usedQuantities(tx, d, [...new Set(lines.map((l) => l.link.sourceLineId))]);
    for (const { line, link } of lines) {
      const { document: source, ...sourceLine } = link.sourceLine;
      if (source.status !== 'VALIDATED' || source.fulfilmentStatus === 'CLOSED') {
        throw new AppError('resource.invalid_state', { params: { state: 'CLOSED' } });
      }
      const before = (used.get(sourceLine.id) ?? ZERO).plus(wanted.get(sourceLine.id) ?? ZERO);
      const left = D(sourceLine.quantity).minus(before);
      if (D(link.quantity).gt(left)) {
        const perUnit = D(line.packagingQuantity).div(D(line.quantity));
        throw new AppError('sales.quantity_exceeds_source', {
          params: { lineNo: line.lineNo, remaining: text4(left.times(perUnit)) },
        });
      }
      const taken = wanted.get(sourceLine.id) ?? ZERO;
      wanted.set(sourceLine.id, taken.plus(D(link.quantity)));
    }
  }

  async function requireClientFile(
    tx: TenantTx,
    d: DossierContext,
    document: DocumentRow,
    client: ClientRow,
  ) {
    if (client.archivedAt) throw invalidField('clientId', 'archived');
    if (isNewSale(document) && client.account.isBlocked) throw new AppError('sales.client_blocked');
    const { missing, unverified } = await assess.identity(tx, d, document, client);
    if (missing.length > 0) {
      throw new AppError('sales.client_identity_incomplete', {
        params: { missing: missing.join(',') },
      });
    }
    if (unverified) throw new AppError('sales.client_unverified');
    if (document.invoiceKind === 'RECAPITULATIVE') {
      if (!client.account.isRegular) throw invalidField('clientId', 'not_regular');
      const period = document.periodStart && monthOf(fromDbDate(document.periodStart));
      if (!period || period >= monthOf(d.fiscalDate)) throw new AppError('sales.recap_month_open');
      await requireAuthorisation(tx, d);
    }
  }

  /** Why a rate shows no TVA. It is printed, and an exempt sale needs its certificate. */
  async function exemptionReasons(
    tx: TenantTx,
    d: DossierContext,
    document: DocumentRow,
    rules: LegalRuleset,
  ): Promise<ReadonlyMap<string, string>> {
    const codes = document.salesDocumentTaxes.map((tax) => tax.tvaCode);
    const company = await tx.dossier.findFirstOrThrow({
      where: { id: d.dossierId },
      select: { taxRegime: true },
    });
    const isFlatRate = company.taxRegime === 'IFU';
    if (codes.some((code) => (code === 'IFU_NONE') !== isFlatRate)) {
      const line = document.salesDocumentLines.findIndex(
        (l) => (l.tvaCode === 'IFU_NONE') !== isFlatRate,
      );
      throw invalidField(`lines.${line}.tvaCode`, 'not_allowed');
    }
    const reasons = new Map<string, string>();
    for (const rate of rules.tvaRates) {
      if (codes.includes(rate.code) && rate.legalMentionFr) reasons.set(rate.code, rate.legalMentionFr);
    }
    if (codes.includes('FRANCHISE')) {
      const date = fromDbDate(document.issueDate);
      const certificate = await partners.exemptionOn(tx, document.partnerId, date);
      if (!certificate) throw new AppError('sales.tax_exemption_missing');
      const mention = reasons.get('FRANCHISE') ?? 'Vente en franchise de TVA';
      reasons.set('FRANCHISE', `${mention}, attestation n° ${certificate.certificateNumber}`);
    }
    return reasons;
  }

  /** Price, margin and credit. Each may pass with a permission or with a supervisor's PIN. */
  async function requireTerms(
    tx: TenantTx,
    ctx: TenantContext,
    d: DossierContext,
    document: DocumentRow,
    client: ClientRow,
    payment: PlannedPayment | null,
  ) {
    const totalTtc = D(document.totalTtc);
    const prices = await assess.prices(tx, d, document);
    const approvals: { price?: string | null; margin?: string | null; credit?: string | null } = {};
    if (prices.changed.length > 0 || prices.discountsMore) {
      approvals.price = await allowOrRefuse(tx, ctx, {
        permission: 'sales.price.override',
        documentId: document.id,
        refusal: 'sales.price_override',
        facts: priceFacts(prices.changed, totalTtc),
      });
    }

    if (isOpen({ flag: 'enforce_pmp_min_margin' }, d.entitlements)) {
      const costs = await assess.costs(tx, d, document);
      const agreed = new Set(
        document.salesDocumentLines
          .filter((line) => sourceOf(line) && !prices.changed.some((c) => c.lineNo === line.lineNo))
          .map((line) => line.id),
      );
      const low = document.salesDocumentLines.filter((line) => {
        const status = costs.get(line.id)?.margin.status;
        // A price agreed on an earlier document was judged there.
        return !agreed.has(line.id) && (status === 'BELOW_COST' || status === 'BELOW_MINIMUM');
      });
      const [first] = low;
      const cost = first && costs.get(first.id);
      if (first && cost) {
        approvals.margin = await allowOrRefuse(tx, ctx, {
          permission: 'sales.margin.override',
          documentId: document.id,
          refusal: 'sales.margin_below_minimum',
          facts: {
            lineNo: `${first.lineNo}`,
            marginRate: text4(cost.margin.rate ?? ZERO),
            minimum: text4(cost.minimum ?? ZERO),
            lines: low.map((line) => line.lineNo).join(','),
            totalTtc: text4(totalTtc),
          },
        });
      }
    }

    if (isNewSale(document)) {
      const credit = await assess.credit(tx, d, document, client, payment?.certain ?? ZERO);
      const facts = {
        limit: text4(D(client.account.creditLimit)),
        exposureAfter: text4(credit.after),
      };
      const isCovered = payment !== null && payment.certain.gte(totalTtc);
      const { oldestDueDate } = await assess.balance(tx, d, client.id);
      const { maxOverdueDays } = client.account;
      if (maxOverdueDays !== null && credit.hasOverdue && !isCovered && oldestDueDate) {
        approvals.credit = await allowOrRefuse(tx, ctx, {
          permission: 'sales.credit_limit.override',
          documentId: document.id,
          refusal: 'sales.client_overdue',
          facts: { days: `${daysBetween(oldestDueDate, d.fiscalDate)}`, maxDays: `${maxOverdueDays}` },
        });
      }
      if (credit.isExceeded && credit.policy === 'BLOCK') {
        approvals.credit = await allowOrRefuse(tx, ctx, {
          permission: 'sales.credit_limit.override',
          documentId: document.id,
          refusal: 'sales.credit_limit_exceeded',
          facts,
        });
      }
    }
    return approvals;
  }

  // 3. Write it ---------------------------------------------------------------------------------

  /** Copies who sells and who buys, because both files may change later. */
  async function writeParties(tx: TenantTx, d: DossierContext, document: DocumentRow, client: ClientRow) {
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
          legalName: company.legalName,
          legalNameAr: company.legalNameAr,
          legalForm: company.legalForm,
          activity: company.activityLabel,
          address: company.address,
          addressAr: company.addressAr,
          rc: company.rc,
          nif: company.nif,
          nis: company.nis,
          ai: company.ai,
          shareCapital: company.shareCapital,
          phone: company.phone,
        },
        {
          legalName: client.legalName,
          legalNameAr: client.legalNameAr,
          legalForm: client.legalForm,
          activity: client.activityLabel,
          address: client.address ?? '',
          addressAr: client.addressAr,
          rc: client.rc,
          nif: client.nif,
          nis: client.nis,
          ai: client.ai,
          phone: client.phone,
          // An avoir names the client as the invoice did.
          ...sameBuyer,
          ...owner,
          role: 'BUYER',
        },
      ],
    });
  }

  async function writeLegalFields(
    tx: TenantTx,
    d: DossierContext,
    document: DocumentRow,
    rules: LegalRuleset,
    reasons: ReadonlyMap<string, string>,
    payment: PlannedPayment | null,
    approvals: { margin?: string | null; credit?: string | null },
  ) {
    const ttc = D(document.totalTtc);
    const stampDuty = payment?.stampDuty ?? ZERO;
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
        ...(payment && { paymentMode: payment.mode, paymentReference: payment.reference }),
        stampDuty: text4(stampDuty),
        netPayable: text4(ttc.plus(stampDuty)),
        amountInWordsFr: isBill ? amountInWordsFr(text4(ttc)) : null,
        amountInWordsAr: isBill ? amountInWordsAr(text4(ttc)) : null,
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
          lots: line.salesLineLots.map((lot) => ({ lotId: lot.lotId, quantity: lot.quantity.toFixed(4) })),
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
        moved = (await inventory.returnSale(tx, v, { salesDocumentId: document.id, date, lines })).lines;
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
        moved = (await inventory.issueSale(tx, v, { salesDocumentId: document.id, date, lines })).lines;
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
    const ttc = D(document.totalTtc);
    const customer = { partnerId: document.partnerId, side: 'CUSTOMER' } as const;
    if (document.type === 'BL') {
      await ledger.adjustExposure(tx, v, { ...customer, uninvoicedDeliveries: text4(ttc) });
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
    if (ttc.eq(ZERO)) return null;
    const { entryId } = await ledger.post(tx, v, {
      ...customer,
      kind: document.type,
      amount: text4(ttc.times(sign)),
      date,
      dueDate: document.dueDate && document.type === 'FACTURE' ? fromDbDate(document.dueDate) : null,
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
    const { occurredAt, ...stamp } = await audit.append(tx, v, {
      type: 'SALES_DOCUMENT',
      id,
      documentNumber: legal.number,
      payload: salesDocumentPayload(
        recordOf(document, { ...legal, validatedById: v.userId, validatedAt: v.now }),
      ),
    });
    const isBill = document.type === 'FACTURE' || document.type === 'AVOIR';
    await tx.salesDocument.updateMany({
      where: { id, dossierId: v.dossierId },
      data: {
        ...legal,
        ...stamp,
        status: 'VALIDATED',
        validatedAt: occurredAt,
        validatedById: v.userId,
        costTotal: costs && text4(costs.cost),
        marginTotal: costs && text4(costs.margin),
        fulfilmentStatus: isBill ? 'NOT_APPLICABLE' : 'OPEN',
        ...(D(document.totalTtc).eq(ZERO) && { settlementStatus: 'PAID' }),
      },
    });
    return requireDocument(tx, v.dossierId, id);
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
    const credited = D(invoice.creditedAmount).plus(D(document.totalTtc));
    await tx.salesDocument.updateMany({
      where: { id: invoice.id, dossierId: v.dossierId },
      data: {
        creditedAmount: text4(credited),
        cancellationStatus: credited.gte(D(invoice.totalTtc)) ? 'CANCELLED' : 'PARTIALLY_CREDITED',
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
  async function settleInvoice(tx: TenantTx, v: ValidationScope, avoir: DocumentRow, entryId: string) {
    const [debt] = await ledger.openItems(tx, v, {
      partnerId: avoir.partnerId,
      side: 'CUSTOMER',
      documentIds: [avoir.correctsId ?? ''],
    });
    if (!debt) return;
    const amount = min(D(debt.remaining), D(avoir.totalTtc));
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
        ttc: document.totalTtc.toFixed(4),
      },
    });
  }

  /** Treasury writes the receipts. The duty it charges is the one printed on the invoice. */
  async function collect(
    tx: TenantTx,
    v: ValidationScope,
    document: DocumentRow,
    debitEntryId: string | null,
    payment: PlannedPayment,
  ): Promise<CollectResult['receipts']> {
    if (!settlement) throw new AppError('resource.not_found');
    const { receipts } = await settlement.collect(tx, v, {
      partnerId: document.partnerId,
      salesDocumentId: document.id,
      debitEntryId,
      parts: payment.parts,
    });
    const charged = sum(receipts.map((receipt) => D(receipt.stampDuty)));
    if (!charged.eq(D(document.stampDuty))) {
      throw new Error(`Receipts charge ${text4(charged)} of duty, the document ${text4(D(document.stampDuty))}`);
    }
    return receipts.map((receipt, index) => ({
      ...receipt,
      change: text4(payment.changes[index] ?? ZERO),
    }));
  }

  return {
    async validate(tx: TenantTx, ctx: TenantContext, id: string, body: Body) {
      const request = inDossier(ctx);
      await takeDraft(tx, request.dossierId, id, body.version);
      const { type, invoiceKind, issueDate } = await tx.salesDocument.findFirstOrThrow({
        where: { id, dossierId: request.dossierId },
        select: { type: true, invoiceKind: true, issueDate: true },
      });
      if (type === 'AVOIR' && !ctx.can('sales.credit_note.create')) {
        throw new AppError('auth.forbidden');
      }
      if (body.payment) {
        if (type !== 'FACTURE' && type !== 'BL') throw invalidField('payment', 'not_allowed');
        if (!ctx.can('treasury.receipt.create')) throw new AppError('auth.forbidden');
      }
      // Nobody can edit an avoir or a monthly invoice, so it takes the day it is validated.
      const date = isDerived({ type, invoiceKind }) ? request.fiscalDate : fromDbDate(issueDate);
      if (type === 'FACTURE') await quota.take(tx, request, date);
      const v = await audit.begin(tx, request);

      const draft = await requireDocument(tx, v.dossierId, id);
      if (draft.salesDocumentLines.length === 0) throw new AppError('sales.document_empty');
      const client = await requireClient(tx, v.dossierId, draft.partnerId);
      const document: DocumentRow = {
        ...draft,
        issueDate: toDbDate(date),
        dueDate:
          draft.invoiceKind === 'RECAPITULATIVE'
            ? toDbDate(addDays(date, client.account.paymentTermDays))
            : draft.dueDate,
      };
      const rules =
        type === 'AVOIR' && draft.rulesetId
          ? await fiscal.rulesetById(tx, draft.rulesetId)
          : await fiscal.rulesetOn(tx, date);

      const taxes = await requireSameTotals(tx, v, document, rules, body.expectedTotalTtc);
      await requireSources(tx, v, document);
      const payment = body.payment
        ? planPayment(await fiscal.rulesetOn(tx, v.fiscalDate), body.payment, D(document.totalTtc))
        : null;
      let approvals: Awaited<ReturnType<typeof requireTerms>> = {};
      let reasons: ReadonlyMap<string, string> = new Map();
      if (type !== 'AVOIR') {
        await requireClientFile(tx, v, document, client);
        reasons = await exemptionReasons(tx, v, document, rules);
        approvals = await requireTerms(tx, ctx, v, document, client, payment);
      }
      const released = await assess.released(tx, v, document);

      await writeParties(tx, v, document, client);
      await writeLegalFields(tx, v, document, rules, reasons, payment, approvals);
      const legal = await fiscal.allocateNumber(tx, v, { documentType: type, issueDate: date });
      const moved = await moveStock(tx, v, document);
      const costs = await freezeCosts(tx, document, moved);
      const entryId = await postAccounts(tx, v, document, taxes, legal, rules.id);
      if (released.gt(ZERO)) {
        await ledger.adjustExposure(tx, v, {
          partnerId: document.partnerId,
          side: 'CUSTOMER',
          uninvoicedDeliveries: text4(released.negated()),
        });
      }

      const sealed = await seal(tx, v, id, legal, costs);
      await followSources(tx, v, sealed);
      if (type === 'AVOIR' && entryId) await settleInvoice(tx, v, sealed, entryId);
      await announce(tx, v, sealed);
      const receipts = payment ? await collect(tx, v, sealed, entryId, payment) : [];

      if (Object.values(approvals).some(Boolean)) {
        await recordAudit(tx, ctx, {
          action: 'sales.document.validated_with_approval',
          entityType: 'sales_document',
          entityId: id,
          after: { number: legal.number, ...approvals },
        });
      }
      return receipts;
    },
  };
}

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
      line.salesLineLots.filter((lot) => lot.isManualChoice).map((lot) => `${line.id}:${lot.lotId}`),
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
async function freezeCosts(
  tx: TenantTx,
  document: DocumentRow,
  moved: ReadonlyMap<string, Money>,
): Promise<{ cost: Money; margin: Money } | null> {
  if (document.type === 'DEVIS' || document.type === 'BC') return null;
  const costs = document.salesDocumentLines.flatMap((line) => {
    const source = sourceOf(line);
    const inherited =
      document.type === 'FACTURE'
        ? source?.document.type === 'BL'
        : document.type === 'AVOIR' && document.avoirReason === 'CANCELLATION';
    const cost = moved.get(line.id) ?? (inherited && source?.unitCost ? D(source.unitCost) : null);
    return cost ? [{ line, cost }] : [];
  });
  if (costs.length > 0) {
    const values = costs.map(({ line, cost }) => Prisma.sql`(${line.id}::uuid, ${text4(cost)}::numeric)`);
    await tx.$executeRaw`
      UPDATE sales_document_lines l SET unit_cost = c.cost
        FROM (VALUES ${Prisma.join(values)}) AS c (id, cost)
       WHERE l.tenant_id = ${document.tenantId}::uuid AND l.id = c.id`;
  }
  const cost = sum(costs.map(({ line, cost: unit }) => unit.times(D(line.quantity)).toDecimalPlaces(4)));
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
