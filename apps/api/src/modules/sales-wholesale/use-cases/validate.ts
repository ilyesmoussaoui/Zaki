import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  inDossier,
  type TenantContext,
  type ValidationScope,
} from '../../../platform/kernel/index.js';
import { addDays, fromDbDate, toDbDate } from '../domain/calendar.js';
import { invalidField } from '../domain/errors.js';
import { D, owedOf, sum, text4, ZERO } from '../domain/money.js';
import { requireClient } from '../repository/clients.js';
import { requireDocument, takeDraft, type DocumentRow } from '../repository/documents.js';
import type { CollectResult, SalesDeps } from '../ports.js';
import { assessment } from './assess.js';
import { packagingUseCases } from './packaging.js';
import { planPayment, type PlannedPayment } from './payment.js';
import { availablePrepayments, modeOfPrepaid, prepaidBy, usePrepayments } from './prepayments.js';
import { freezeCosts, postingUseCases } from './posting.js';
import { validationRules, type Approvals } from './rules.js';

type Body = z.output<typeof api.salesDocuments.validate.body>;

const isDerived = (document: Pick<DocumentRow, 'type' | 'invoiceKind'>) =>
  document.type === 'AVOIR' || document.invoiceKind === 'RECAPITULATIVE';

/** F9: takes the number, moves the stock, records debt, taxes and proof, all or nothing. */
export function validationUseCases(deps: SalesDeps) {
  const { partners, fiscal, audit, quota, settlement } = deps;
  const { ledger } = partners;
  const assess = assessment(deps);
  const rules = validationRules(deps);
  const posting = postingUseCases(deps);
  const packaging = packagingUseCases(deps);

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
      throw new Error(
        `Receipts charge ${text4(charged)} of duty, the document ${text4(D(document.stampDuty))}`,
      );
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
      const ruleset =
        type === 'AVOIR' && draft.rulesetId
          ? await fiscal.rulesetById(tx, draft.rulesetId)
          : await fiscal.rulesetOn(tx, date);

      const taxes = await rules.requireSameTotals(tx, v, document, ruleset, body.expectedTotalTtc);
      await rules.requireSources(tx, v, document);
      await packaging.requireSame(tx, v, document);
      const prepayments = await availablePrepayments(tx, v, ledger, document);
      const [owed, prepaid] = [owedOf(document), prepaidBy(prepayments)];
      const payment = body.payment
        ? planPayment(await fiscal.rulesetOn(tx, v.fiscalDate), body.payment, { owed, prepaid })
        : null;
      const terms = payment ?? (prepaid.gte(owed) ? modeOfPrepaid(prepayments) : null);
      let approvals: Approvals = {};
      let reasons: ReadonlyMap<string, string> = new Map();
      if (type !== 'AVOIR') {
        await rules.requireClientFile(tx, v, document, client);
        reasons = await rules.exemptionReasons(tx, v, document, ruleset);
        approvals = await rules.requireTerms(tx, ctx, v, document, client, payment);
      }
      const released = await assess.released(tx, v, document);

      await posting.writeParties(tx, v, document, client);
      await posting.writeLegalFields(tx, v, document, client, ruleset, reasons, {
        terms,
        stampDuty: payment?.stampDuty ?? ZERO,
        approvals,
      });
      const legal = await fiscal.allocateNumber(tx, v, { documentType: type, issueDate: date });
      const moved = await posting.moveStock(tx, v, document);
      await packaging.move(tx, v, document);
      const costs = await freezeCosts(deps, tx, v, document, moved);
      const entryId = await posting.postAccounts(tx, v, document, taxes, legal, ruleset.id);
      if (released.gt(ZERO)) {
        await ledger.adjustExposure(tx, v, {
          partnerId: document.partnerId,
          side: 'CUSTOMER',
          uninvoicedDeliveries: text4(released.negated()),
        });
      }

      const sealed = await posting.seal(tx, v, id, legal, costs);
      await posting.followSources(tx, v, sealed);
      if (type === 'AVOIR' && entryId) await posting.settleInvoice(tx, v, sealed, entryId);
      if (entryId) await usePrepayments(tx, v, ledger, entryId, prepayments);
      await posting.announce(tx, v, sealed);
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
