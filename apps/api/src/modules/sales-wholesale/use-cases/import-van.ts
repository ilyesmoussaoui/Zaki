import { api } from '@zaki/contracts';
import { toAmount, type SalesDocumentRecord, type SalesPartyRecord } from '@zaki/fiscal-engine';
import { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import type { ValidationScope } from '../../../platform/kernel/index.js';
import { freezeCustomFields } from '../../custom-fields/index.js';
import type { ChainStamp } from '../../audit-isca/index.js';
import type { SaleAnomaly, VanSales } from '../contract.js';
import { toDbDate } from '../domain/calendar.js';
import { exposureView } from '../domain/credit.js';
import { D, sum, text4, ZERO } from '../domain/money.js';
import type { SalesDeps } from '../ports.js';
import { findClient, termsOf } from '../repository/clients.js';
import { requireDocument } from '../repository/documents.js';
import { postingUseCases, printedFields } from './posting.js';

const paymentModes = z.enum([...api.paymentMethod.options, 'ON_CREDIT', 'MIXED']);
const day = (date: string | null) => (date === null ? null : toDbDate(date));

/** Writes the rows as a draft, the only state in which PostgreSQL accepts them. */
async function storeRows(tx: TenantTx, v: ValidationScope, record: SalesDocumentRecord) {
  const owner = { tenantId: v.tenantId, dossierId: v.dossierId };
  const documentId = record.id;
  await tx.salesDocument.create({
    data: {
      ...owner,
      id: documentId,
      type: record.type,
      invoiceKind: record.invoiceKind,
      issueDate: toDbDate(record.issueDate),
      dueDate: day(record.dueDate),
      validUntil: day(record.validUntil),
      deliveryDate: day(record.deliveryDate),
      periodStart: day(record.periodStart),
      periodEnd: day(record.periodEnd),
      channel: record.channel,
      establishmentId: record.establishmentId,
      partnerId: record.partnerId,
      warehouseId: record.warehouseId,
      salesRepId: record.salesRepId,
      tourId: record.tourId,
      priceTierId: record.priceTierId,
      rulesetId: record.ruleset.id,
      paymentMode: record.paymentMode === null ? null : paymentModes.parse(record.paymentMode),
      paymentReference: record.paymentReference,
      blAuthorizationNo: record.blAuthorizationNo,
      blAuthorizationDate: day(record.blAuthorizationDate),
      deliveryAddress: record.deliveryAddress,
      vehiclePlate: record.vehiclePlate,
      driverName: record.driverName,
      driverIdNumber: record.driverIdNumber,
      customerOrderRef: record.customerOrderRef,
      notes: record.notes,
      grossHt: toAmount(record.grossHt),
      lineDiscountTotal: toAmount(record.lineDiscountTotal),
      globalDiscountRate: toAmount(record.globalDiscountRate),
      globalDiscountAmount: toAmount(record.globalDiscountAmount),
      totalHt: toAmount(record.totalHt),
      totalTva: toAmount(record.totalTva),
      totalTtc: toAmount(record.totalTtc),
      stampDuty: toAmount(record.stampDuty),
      packagingDepositTotal: toAmount(record.packagingDepositTotal),
      netPayable: toAmount(record.netPayable),
      amountInWordsFr: record.amountInWordsFr,
      amountInWordsAr: record.amountInWordsAr,
      createdById: record.validatedById,
    },
  });
  const party = (role: 'SELLER' | 'BUYER', p: SalesPartyRecord) => ({
    ...owner,
    documentId,
    role,
    legalName: p.legalName,
    legalNameAr: p.legalNameAr,
    legalForm: p.legalForm,
    activity: p.activity,
    address: p.address,
    addressAr: p.addressAr,
    rc: p.rc,
    nif: p.nif,
    nis: p.nis,
    ai: p.ai,
    shareCapital: p.shareCapital === null ? null : toAmount(p.shareCapital),
    phone: p.phone,
    bankAccount: p.bankAccount,
  });
  await tx.salesDocumentParty.createMany({
    data: [party('SELLER', record.seller), party('BUYER', record.buyer)],
  });
  await tx.salesDocumentLine.createMany({
    data: record.lines.map((line) => ({
      ...owner,
      documentId,
      id: line.id,
      lineNo: line.lineNo,
      productId: line.productId,
      packagingId: line.packagingId,
      warehouseId: line.warehouseId,
      description: line.description,
      descriptionAr: line.descriptionAr,
      packagingLabel: line.packagingLabel,
      packagingQuantity: toAmount(line.packagingQuantity),
      quantity: toAmount(line.quantity),
      unitPriceHt: toAmount(line.unitPriceHt),
      discountRate: toAmount(line.discountRate),
      discountAmount: toAmount(line.discountAmount),
      isFreeGoods: line.isFreeGoods,
      promotionId: line.promotionId,
      freeForLineId: line.freeForLineId,
      globalDiscountShare: toAmount(line.globalDiscountShare),
      lineHt: toAmount(line.lineHt),
      tvaCode: line.tvaCode,
      tvaRate: toAmount(line.tvaRate),
    })),
  });
  await tx.salesLineLot.createMany({
    data: record.lines.flatMap((line) =>
      line.lots.map((lot) => ({
        ...owner,
        lineId: line.id,
        lotId: lot.lotId,
        quantity: toAmount(lot.quantity),
      })),
    ),
  });
  await tx.salesDocumentTax.createMany({
    data: record.taxes.map((tax) => ({
      ...owner,
      documentId,
      tvaCode: tax.tvaCode,
      tvaRate: toAmount(tax.tvaRate),
      baseHt: toAmount(tax.baseHt),
      tvaAmount: toAmount(tax.tvaAmount),
      serviceHt: toAmount(tax.serviceHt),
      serviceTva: toAmount(tax.serviceTva),
      exemptionReason: tax.exemptionReason,
    })),
  });
}

export function createVanSales(deps: SalesDeps): VanSales {
  const { partners, fiscal, quota } = deps;
  const posting = postingUseCases(deps);

  /** The sale has happened, so what the office would have refused is only reported. */
  async function anomaliesOf(
    tx: TenantTx,
    v: ValidationScope,
    record: SalesDocumentRecord,
  ): Promise<SaleAnomaly[]> {
    const found: SaleAnomaly[] = [];
    const ruleset = await fiscal.rulesetOn(tx, record.issueDate);
    if (ruleset.contentSha256 !== record.ruleset.contentSha256) {
      found.push({
        code: 'RULESET_DIFFERS',
        expected: `${ruleset.code} v${ruleset.version}`,
        found: `${record.ruleset.code} v${record.ruleset.version}`,
      });
    }
    const client = await findClient(tx, v.dossierId, record.partnerId);
    if (!client) return [...found, { code: 'CLIENT_WITHOUT_ACCOUNT' }];
    if (client.account.isBlocked) {
      found.push({ code: 'CLIENT_BLOCKED', reason: client.account.blockedReason });
    }
    const b = await partners.ledger.balance(tx, v, { partnerId: client.id, side: 'CUSTOMER' });
    const { limit, total } = exposureView(
      {
        balance: D(b.balance),
        uninvoiced: D(b.uninvoicedDeliveries),
        checks: D(b.checksInPortfolio),
      },
      termsOf(client.account),
    );
    if (limit !== null && D(total).gt(D(limit))) {
      found.push({ code: 'CREDIT_LIMIT_EXCEEDED', limit, exposure: total });
    }
    return found;
  }

  return {
    async importValidated(
      tx: TenantTx,
      v: ValidationScope,
      record: SalesDocumentRecord,
      stamp: ChainStamp,
    ) {
      const { type } = record;
      if (type !== 'BL' && type !== 'FACTURE') throw new Error(`A van cannot make a ${type}`);
      if (record.sources.length > 0 || record.lines.some((line) => line.sources.length > 0)) {
        throw new Error(`Van document ${record.number} names earlier documents`);
      }
      const series = await tx.numberingSeries.findFirstOrThrow({
        where: { id: record.seriesId, dossierId: v.dossierId },
        select: { seriesCode: true },
      });
      const legal = await fiscal.importNumber(tx, v, {
        documentType: type,
        seriesCode: series.seriesCode,
        issueDate: record.issueDate,
        numberValue: BigInt(record.numberValue),
      });
      if (legal.number !== record.number) {
        throw new Error(`Van document ${record.number} should be ${legal.number}`);
      }
      if (type === 'FACTURE') await quota.record(tx, v, record.issueDate);

      await storeRows(tx, v, record);
      const draft = await requireDocument(tx, v.dossierId, record.id);
      await tx.salesDocument.updateMany({
        where: { id: draft.id, dossierId: v.dossierId },
        data: {
          customFields: await freezeCustomFields(tx, v, {
            ...printedFields(draft, draft.partner.customFields),
            allowMissing: true,
          }),
        },
      });
      const taxes = record.taxes.map((tax) => ({
        tvaCode: tax.tvaCode,
        tvaRate: D(toAmount(tax.tvaRate)),
        baseHt: D(toAmount(tax.baseHt)),
        tvaAmount: D(toAmount(tax.tvaAmount)),
        serviceHt: D(toAmount(tax.serviceHt)),
        serviceTva: D(toAmount(tax.serviceTva)),
      }));
      await posting.postAccounts(tx, v, draft, taxes, legal, record.ruleset.id);
      const sealed = await posting.close(tx, v, draft, legal, stamp, null, record.validatedById);
      await posting.announce(tx, v, sealed);
      return { anomalies: await anomaliesOf(tx, v, record) };
    },

    async recordCosts(tx: TenantTx, v: ValidationScope, { salesDocumentId, lines }) {
      const document = await requireDocument(tx, v.dossierId, salesDocumentId);
      const units = new Map(lines.map((line) => [line.salesLineId, D(line.unitCost)]));
      const goods = document.salesDocumentLines.filter((line) => line.product?.kind === 'GOODS');
      if (goods.some((line) => !units.has(line.id))) {
        throw new Error(`Some goods of ${salesDocumentId} came without a cost`);
      }
      // The lines are closed. Their cost stays with the stock movements.
      const cost = sum(
        goods.map((line) =>
          (units.get(line.id) ?? ZERO).times(D(line.quantity)).toDecimalPlaces(4),
        ),
      );
      await tx.salesDocument.updateMany({
        where: { id: document.id, dossierId: v.dossierId },
        data: {
          costTotal: text4(cost),
          marginTotal: text4(D(document.totalHt).minus(cost)),
        },
      });
    },
  };
}
