import type { api } from '@zaki/contracts';
import { FiscalError } from '@zaki/fiscal-engine';
import type { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import { AppError, type DossierContext } from '../../../platform/kernel/index.js';
import {
  computeCreditNote,
  everythingLeft,
  type CreditNoteAmounts,
  type CreditWish,
  type EarlierCredits,
  type InvoiceLine,
} from '../domain/credit-note.js';
import { invalidField } from '../domain/errors.js';
import { isAmountCorrection } from '../domain/flow.js';
import { D, sum, text4 } from '../domain/money.js';
import {
  creditedSoFar,
  newIds,
  requireDocument,
  type DocumentRow,
} from '../repository/documents.js';
import type { SalesDeps } from '../ports.js';
import { linkSources, requireStep } from './drafting.js';
import { createEmptyDraft } from './drafts.js';
import { packagingUseCases } from './packaging.js';

type Input = z.output<typeof api.salesDocuments.creditNote.body>;

export const invoiceLines = (invoice: DocumentRow): InvoiceLine[] =>
  invoice.salesDocumentLines.map((line) => ({
    id: line.id,
    lineNo: line.lineNo,
    tvaCode: line.tvaCode,
    tvaRate: D(line.tvaRate),
    quantity: D(line.quantity),
    packagingQuantity: D(line.packagingQuantity),
    unitPriceHt: D(line.unitPriceHt),
    discountRate: D(line.isFreeGoods ? '100' : line.discountRate),
    documentDiscount: D(line.globalDiscountShare),
    ht: D(line.lineHt),
    isService: line.product?.kind === 'SERVICE',
  }));

export async function earlierCredits(
  tx: TenantTx,
  d: DossierContext,
  invoiceId: string,
): Promise<EarlierCredits & { readonly ttc: ReturnType<typeof sum> }> {
  const credited = await creditedSoFar(tx, d, invoiceId);
  return {
    lines: credited.lines.map((line) => ({
      ...line,
      isCorrection: isAmountCorrection(line.reason),
    })),
    taxes: credited.taxes,
    ttc: sum(credited.ttc),
  };
}

/** Turns "more than is left" into the answer that names the line. */
export function creditOrRefuse(
  invoice: readonly InvoiceLine[],
  earlier: EarlierCredits,
  wishes: readonly CreditWish[],
): CreditNoteAmounts {
  try {
    return computeCreditNote(invoice, earlier, wishes);
  } catch (error) {
    if (!(error instanceof FiscalError)) throw error;
    if (error.code === 'AVOIR_EMPTY') throw new AppError('sales.document_empty');
    if (error.code === 'AVOIR_QUANTITY_EXCEEDED' || error.code === 'AVOIR_AMOUNT_EXCEEDED') {
      const lineNo = Number(error.params.line);
      const line = invoice.find((l) => l.lineNo === lineNo);
      const left = everythingLeft(invoice, earlier).find((w) => w.lineId === line?.id);
      throw new AppError('sales.quantity_exceeds_source', {
        params: {
          lineNo,
          remaining:
            left && line && 'quantity' in left
              ? text4(left.quantity.times(line.packagingQuantity).div(line.quantity))
              : '0.0000',
        },
      });
    }
    throw invalidField('lines', error.code.toLowerCase());
  }
}

export function creditNoteUseCases(deps: SalesDeps) {
  const packaging = packagingUseCases(deps);
  return {
    async create(
      tx: TenantTx,
      d: DossierContext,
      invoiceId: string,
      input: Input,
    ): Promise<string> {
      const invoice = await requireDocument(tx, d.dossierId, invoiceId);
      requireStep(invoice, 'AVOIR');
      const correction = isAmountCorrection(input.reason);
      if (correction && input.returnsGoods) throw invalidField('returnsGoods', 'price_only');
      if (correction && !input.lines) throw invalidField('lines', 'required');

      const lines = invoiceLines(invoice);
      const earlier = await earlierCredits(tx, d, invoiceId);
      const wishes = input.lines
        ? input.lines.map((wanted, index): CreditWish => {
            const line = lines.find((l) => l.id === wanted.lineId);
            if (!line) throw invalidField(`lines.${index}.lineId`, 'unknown');
            if (correction !== 'amountHt' in wanted) {
              throw invalidField(
                `lines.${index}`,
                correction ? 'amount_expected' : 'quantity_expected',
              );
            }
            if ('amountHt' in wanted) return { lineId: line.id, amountHt: D(wanted.amountHt) };
            const quantity = D(
              text4(D(wanted.quantity).times(line.quantity).div(line.packagingQuantity)),
            );
            return { lineId: line.id, quantity };
          })
        : everythingLeft(lines, earlier);
      const amounts = creditOrRefuse(lines, earlier, wishes);

      const id = await createEmptyDraft(tx, d, {
        type: 'AVOIR',
        partnerId: invoice.partnerId,
        issueDate: d.fiscalDate,
        invoiceKind: null,
        avoir: {
          correctsId: invoice.id,
          salesRepId: invoice.salesRepId,
          avoirKind: amounts.ttc.eq(D(invoice.totalTtc)) ? 'FULL' : 'PARTIAL',
          avoirReason: input.reason,
        },
      });
      const ids = await newIds(tx, amounts.lines.length);
      const owner = { tenantId: d.tenantId, dossierId: d.dossierId };
      const rows = new Map(invoice.salesDocumentLines.map((line) => [line.id, line]));
      const drafted = amounts.lines.map((credited, index) => {
        const row = rows.get(credited.source.id);
        const lineId = ids[index];
        if (!row || !lineId) throw new Error('Every credited line comes from the invoice');
        return { credited, row, lineId, lineNo: index + 1 };
      });
      await tx.salesDocumentLine.createMany({
        data: drafted.map(({ credited, row, lineId, lineNo }) => ({
          ...owner,
          id: lineId,
          documentId: id,
          lineNo,
          productId: row.productId,
          packagingId: correction ? null : row.packagingId,
          // A depot on the line of an avoir means that the goods go back into it.
          warehouseId: input.returnsGoods ? row.warehouseId : null,
          description: row.description,
          descriptionAr: row.descriptionAr,
          packagingLabel: correction ? null : row.packagingLabel,
          packagingQuantity: text4(credited.packagingQuantity),
          quantity: text4(credited.quantity),
          unitPriceHt: text4(credited.unitPriceHt),
          discountRate: correction ? '0' : row.discountRate.toFixed(4),
          discountAmount: text4(credited.discount),
          globalDiscountShare: text4(credited.documentDiscount),
          isFreeGoods: row.isFreeGoods,
          promotionId: row.promotionId,
          lineHt: text4(credited.ht),
          tvaCode: row.tvaCode,
          tvaRate: row.tvaRate.toFixed(4),
        })),
      });
      await tx.salesDocumentTax.createMany({
        data: amounts.taxes.map((tax) => ({
          ...owner,
          documentId: id,
          tvaCode: tax.tvaCode,
          tvaRate: text4(tax.tvaRate),
          baseHt: text4(tax.baseHt),
          tvaAmount: text4(tax.tvaAmount),
          serviceHt: text4(tax.serviceHt),
          serviceTva: text4(tax.serviceTva),
          exemptionReason:
            invoice.salesDocumentTaxes.find((t) => t.tvaCode === tax.tvaCode)?.exemptionReason ??
            null,
        })),
      });
      await linkSources(
        tx,
        d,
        id,
        drafted.map(({ credited, row, lineId }) => ({
          sourceLineId: row.id,
          targetLineId: lineId,
          quantity: text4(credited.quantity),
        })),
        [invoice],
      );
      const deposit = await packaging.onCreditNote(tx, d, {
        id,
        partnerId: invoice.partnerId,
        invoice,
        reason: input.reason,
        returnsGoods: input.returnsGoods,
        lines: drafted.map(({ credited, row }) => ({
          packagingId: correction ? null : row.packagingId,
          packagingQuantity: text4(credited.packagingQuantity),
          quantity: text4(credited.quantity),
          sourceLineId: row.id,
        })),
        chosen: input.packagingDeposits,
      });
      await tx.salesDocument.updateMany({
        where: { id, dossierId: d.dossierId },
        data: {
          rulesetId: invoice.rulesetId,
          warehouseId: input.returnsGoods ? invoice.warehouseId : null,
          paymentMode: 'ON_CREDIT',
          notes: input.note ?? null,
          grossHt: text4(amounts.gross),
          lineDiscountTotal: text4(amounts.discount),
          globalDiscountAmount: text4(amounts.documentDiscount),
          totalHt: text4(amounts.ht),
          totalTva: text4(amounts.tva),
          totalTtc: text4(amounts.ttc),
          packagingDepositTotal: text4(deposit),
          packagingDepositsTyped: input.packagingDeposits !== undefined,
          netPayable: text4(amounts.ttc.plus(deposit)),
        },
      });
      return id;
    },
  };
}
