import type { api } from '@zaki/contracts';
import type { z } from 'zod';
import { recordAudit, type TenantTx } from '../../../platform/database/index.js';
import { AppError, inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import { publishDomainEvent } from '../../../platform/outbox/index.js';
import { D, notFound, text4, text8, ZERO } from '../../catalog-colisage/index.js';
import { settledDifference } from '../domain/exchange.js';
import { total } from '../domain/landed-cost.js';
import type { ImportDeps } from '../ports.js';
import * as repo from '../repository.js';
import { change } from './files.js';
import { freePayments } from './view.js';

/** The invoice was recorded at one rate and paid by the bank at another. */
export async function settleExchange(
  deps: ImportDeps,
  { id, partId }: { id: string; partId: string },
  body: z.output<typeof api.importFiles.settleExchange.body>,
  ctx: TenantContext,
  tx: TenantTx,
) {
  const v = await deps.audit.begin(tx, inDossier(ctx));
  const target = { id, version: body.version, while: ['RECEIVED', 'COSTED', 'CLOSED'] as const };
  return change(deps, tx, v, target, async (file) => {
    const invoice = file.importInvoices.find((row) => row.id === partId);
    if (!invoice?.purchaseDocumentId) throw notFound();
    if (invoice.exchangeDifference) throw new AppError('imports.no_exchange_difference');
    const { purchaseDocumentId } = invoice;
    const { ledger } = deps.partners;
    const account = { partnerId: file.partnerId, side: 'SUPPLIER' as const };
    const open = await ledger.openItems(tx, v, account);
    const debt = open.find((item) => item.purchaseDocumentId === purchaseDocumentId);
    const credits = freePayments(open);
    const agreed = D(body.amount);
    const kind = settledDifference(
      {
        recorded: D(invoice.amountDzd),
        remaining: D(debt?.remaining ?? '0'),
        unallocated: total(credits.map((item) => D(item.remaining).neg())),
      },
      agreed,
    );
    if (!kind) throw new AppError('imports.no_exchange_difference');

    const amount = text4(agreed);
    const { entryId } = await ledger.post(tx, v, {
      ...account,
      kind: 'ADJUSTMENT',
      amount,
      date: v.fiscalDate,
      dueDate: null,
      reference: invoice.number,
      label: file.number,
      purchaseDocumentId,
    });
    if (kind === 'GAIN' && debt) {
      await ledger.allocate(tx, v, {
        creditEntryId: entryId,
        date: v.fiscalDate,
        to: [{ debitEntryId: debt.entryId, amount: text4(agreed.neg()) }],
      });
    }
    let left = kind === 'LOSS' ? agreed : ZERO;
    for (const credit of credits) {
      if (left.isZero()) break;
      const available = D(credit.remaining).neg();
      const used = available.lt(left) ? available : left;
      await ledger.allocate(tx, v, {
        creditEntryId: credit.entryId,
        date: v.fiscalDate,
        to: [{ debitEntryId: entryId, amount: text4(used) }],
      });
      left = left.minus(used);
    }
    await tx.importInvoice.updateMany({
      where: { id: partId },
      data: { exchangeDifference: amount },
    });
    await publishDomainEvent(tx, {
      tenantId: v.tenantId,
      dossierId: v.dossierId,
      type: 'import.exchange.settled.v1',
      aggregateType: 'import_invoice',
      aggregateId: partId,
      payload: {
        date: v.fiscalDate,
        number: file.number,
        label: `${invoice.number} ${file.partner.legalName}`,
        partnerId: file.partnerId,
        partnerName: file.partner.legalName,
        amount,
      },
    });
    await recordAudit(tx, ctx, {
      action: 'imports.exchange.settled',
      entityType: 'import_file',
      entityId: id,
      after: { invoice: invoice.number, amount },
    });
  });
}

export const listRates = (deps: ImportDeps, ctx: TenantContext) =>
  deps.db.withTenant(ctx, async (tx) => {
    const currencies = await tx.currency.findMany({ orderBy: { code: 'asc' } });
    const rates = await repo.latestRates(tx, ctx.tenantId);
    const last = (code: string, source: repo.RateSource) => {
      const found = rates.find((row) => row.code === code && row.source === source);
      return found ? { date: found.date, rate: text8(D(found.rate)) } : null;
    };
    return {
      currencies: currencies.map(({ code, nameFr, nameAr, symbol }) => ({
        ...{ code, nameFr, nameAr, symbol },
        invoiceRate: last(code, 'INVOICE'),
        customsRate: last(code, 'CUSTOMS'),
      })),
    };
  });
