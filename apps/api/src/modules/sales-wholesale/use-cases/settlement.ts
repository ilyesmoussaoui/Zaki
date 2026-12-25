import type { TenantTx } from '../../../platform/database/index.js';
import type { ValidationScope } from '../../../platform/kernel/index.js';
import type { FiscalDz, NewTaxEntry, TaxPartner } from '../../fiscal-dz/index.js';
import type { SettlementListener } from '../../partners/index.js';
import { fromDbDate } from '../domain/calendar.js';
import { D, owedOf, text4, ZERO } from '../domain/money.js';
import { serviceTvaDue } from '../domain/totals.js';

/** Who the client was on the day of the document, for the tax statements. */
export async function taxPartnerOf(
  tx: TenantTx,
  document: { readonly id: string; readonly partnerId: string },
): Promise<TaxPartner & { readonly isConsumer: boolean }> {
  const buyer = await tx.salesDocumentParty.findFirstOrThrow({
    where: { documentId: document.id, role: 'BUYER' },
  });
  const { kind, dgiRegistrationNo } = await tx.partner.findFirstOrThrow({
    where: { id: document.partnerId },
    select: { kind: true, dgiRegistrationNo: true },
  });
  return {
    id: document.partnerId,
    name: buyer.legalName,
    nif: buyer.nif,
    rc: buyer.rc,
    ai: buyer.ai,
    address: buyer.address,
    dgiRegistrationNo,
    isConsumer: kind === 'INDIVIDUAL',
  };
}

/** A UUID in 25 characters, because a tax entry's key holds 40. */
const short = (uuid: string) => BigInt(`0x${uuid.replaceAll('-', '')}`).toString(36);

/**
 * Follows the money of each Facture and avoir: what is settled, and the TVA of services, which
 * falls due when the client pays. A separate factory, because partners calls it and sales
 * calls partners.
 */
export const createSalesSettlement = (fiscal: FiscalDz): SettlementListener => ({
  async settlementChanged(tx: TenantTx, v: ValidationScope, change): Promise<void> {
    if (change.side !== 'CUSTOMER') return;
    const document = await tx.salesDocument.findFirstOrThrow({
      where: { id: change.documentId, dossierId: v.dossierId },
      include: { salesDocumentTaxes: true },
    });
    const owed = owedOf(document);
    const settled = D(change.settledTotal);
    await tx.salesDocument.updateMany({
      where: { id: document.id, dossierId: v.dossierId },
      data: {
        settledAmount: text4(settled),
        settlementStatus: settled.gte(owed) ? 'PAID' : settled.gt(ZERO) ? 'PARTIAL' : 'UNPAID',
      },
    });

    const services = document.salesDocumentTaxes.filter((tax) => D(tax.serviceHt).gt(ZERO));
    if (services.length === 0) return;
    const { number, rulesetId } = document;
    if (!number || !rulesetId)
      throw new Error(`Document ${document.id} was settled before it had a number`);
    const { isConsumer, ...partner } = await taxPartnerOf(tx, document);
    const steps = { before: D(document.settledAmount), after: settled };
    await fiscal.recordTax(
      tx,
      v,
      services.flatMap((tax): NewTaxEntry[] => {
        const due = serviceTvaDue(
          { serviceHt: D(tax.serviceHt), serviceTva: D(tax.serviceTva) },
          owed,
          steps,
        );
        if (due.base.eq(ZERO) && due.tva.eq(ZERO)) return [];
        const sign = document.type === 'AVOIR' ? -1 : 1;
        return [
          {
            kind: 'TVA_COLLECTED',
            source: 'SALES_DOCUMENT',
            sourceId: document.id,
            sourceLineKey: `${tax.tvaCode}:${short(change.allocationId)}`,
            rulesetId,
            tvaCode: tax.tvaCode,
            rate: tax.tvaRate.toFixed(4),
            baseHt: text4(due.base.times(sign)),
            taxAmount: text4(due.tva.times(sign)),
            taxPointDate: change.date,
            isWholesale: !isConsumer,
            document: { number, date: fromDbDate(document.issueDate) },
            partner,
          },
        ];
      }),
    );
  },
});
