import { isOpen } from '@zaki/contracts';
import type { LegalRuleset } from '@zaki/fiscal-engine';
import type { TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  type DossierContext,
  type TenantContext,
} from '../../../platform/kernel/index.js';
import { fromDbDate, monthOf } from '../domain/calendar.js';
import { invalidField } from '../domain/errors.js';
import { isAmountCorrection } from '../domain/flow.js';
import { D, owedOf, text4, ZERO, type Money } from '../domain/money.js';
import { priceFacts } from '../domain/pricing.js';
import { computeTotals, type TaxRow } from '../domain/totals.js';
import type { ClientRow } from '../repository/clients.js';
import { requireDocument, usedQuantities, type DocumentRow } from '../repository/documents.js';
import type { SalesDeps } from '../ports.js';
import { allowOrRefuse } from './approval.js';
import { assessment, isNewSale, sourceOf } from './assess.js';
import { requireAuthorisation } from './conversions.js';
import { creditOrRefuse, earlierCredits, invoiceLines } from './credit-notes.js';
import type { PlannedPayment } from './payment.js';

/** Who let a sale pass a rule. Null: the user could decide alone. */
export interface Approvals {
  price?: string | null;
  margin?: string | null;
  credit?: string | null;
}

/** Everything that can refuse a document. Nothing here writes. */
export function validationRules(deps: SalesDeps) {
  const { partners } = deps;
  const assess = assessment(deps);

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
            document.invoiceKind === 'RECAPITULATIVE'
              ? {
                  shares: new Map(
                    document.salesDocumentLines.map((l) => [l.lineNo, l.globalDiscountShare]),
                  ),
                }
              : D(document.globalDiscountRate).gt(ZERO)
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

  /** Nobody can deliver, invoice or credit more than the earlier document still holds. */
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

  /** What the law and the company want to know of a client before a sale. */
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
      if (codes.includes(rate.code) && rate.legalMentionFr)
        reasons.set(rate.code, rate.legalMentionFr);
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
    const approvals: Approvals = {};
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
      const isCovered = payment !== null && payment.certain.gte(owedOf(document));
      const { maxOverdueDays } = client.account;
      if (maxOverdueDays !== null && credit.hasOverdue && !isCovered) {
        approvals.credit = await allowOrRefuse(tx, ctx, {
          permission: 'sales.credit_limit.override',
          documentId: document.id,
          refusal: 'sales.client_overdue',
          facts: { days: `${credit.daysLate}`, maxDays: `${maxOverdueDays}` },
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

  return { requireSameTotals, requireSources, requireClientFile, exemptionReasons, requireTerms };
}
