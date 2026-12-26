import { ALERT_LIST, EVENTS, type EventPayload, type EventType } from '@zaki/contracts';
import { z } from 'zod';
import type { DomainEvent, EventHandler } from '../../../../platform/kernel/index.js';
import { D, sum, text4, ZERO } from '../domain/amounts.js';
import type { OwnerDeps } from '../ports.js';
import type { Rule } from '../repository/alerts.js';
import { linesBelowCost, saleOf, salesDocumentOf, type SaleRow } from '../repository/figures.js';
import { closeOfDay } from './digest.js';
import { watching, type Watch } from './watching.js';

const reaches = (rule: Rule | null, amount: string): boolean =>
  rule !== null &&
  D(amount)
    .abs()
    .gte(D(rule.threshold ?? '0'));

async function lookAtSale(w: Watch, documentId: string): Promise<void> {
  const sale = await saleOf(w.tx, w.company, documentId);
  if (!sale) return;
  const document = {
    documentId,
    documentType: sale.documentType,
    number: sale.number,
    partnerName: sale.partnerName,
  };
  const entity = { type: 'sales_document', id: documentId };
  const ttc = text4(sale.ttc);
  if (sale.voids && reaches(w.rule('VOIDED_SALE'), ttc)) {
    const { corrects, by } = sale;
    await w.tell({
      facts: { code: 'VOIDED_SALE', data: { ...document, corrects, ttc, by } },
      ...{ key: documentId, entity },
    });
  }
  if (sale.documentType === 'AVOIR') return;
  if (sale.creditApprovedBy && reaches(w.rule('CREDIT_OVERRIDE'), ttc)) {
    const approvedBy = sale.creditApprovedBy;
    await w.tell({
      facts: { code: 'CREDIT_OVERRIDE', data: { ...document, ttc, approvedBy } },
      ...{ key: documentId, entity },
    });
  }
  await lookAtCosts(w, documentId, document, sale);
}

async function lookAtCosts(
  w: Watch,
  documentId: string,
  document: { documentId: string; number: string; partnerName: string } & Pick<
    SaleRow,
    'documentType'
  >,
  sale: SaleRow,
): Promise<void> {
  const rule = w.rule('BELOW_COST');
  if (!rule) return;
  const lines = await linesBelowCost(w.tx, w.company, documentId);
  const loss = text4(sum(lines.map((line) => line.loss)));
  if (lines.length === 0 || !reaches(rule, loss)) return;
  await w.tell({
    facts: {
      code: 'BELOW_COST',
      data: {
        ...document,
        count: lines.length,
        lines: lines.slice(0, ALERT_LIST),
        loss,
        by: sale.by,
        approvedBy: sale.marginApprovedBy,
      },
    },
    key: documentId,
    entity: { type: 'sales_document', id: documentId },
  });
}

const chainBroken = z.object({ chainId: z.string(), findings: z.int() });

export function eventHandlers(deps: OwnerDeps): EventHandler[] {
  const on = <T>(
    type: string,
    schema: z.ZodType<T>,
    react: (w: Watch, payload: T, event: DomainEvent) => Promise<void>,
  ): EventHandler => ({
    name: `reports-exports.${type}`,
    type,
    async handle(event, tx) {
      const { tenantId, dossierId } = event;
      if (!dossierId) return;
      const w = await watching(deps, tx, { tenantId, dossierId });
      if (w) await react(w, schema.parse(event.payload), event);
    },
  });
  const known = <T extends EventType>(
    type: T,
    react: (w: Watch, payload: EventPayload<T>, event: DomainEvent) => Promise<void>,
  ) => on(type, EVENTS[type] as unknown as z.ZodType<EventPayload<T>>, react);

  return [
    known('sales.document.validated.v1', (w, _, event) => lookAtSale(w, event.aggregateId)),
    // A delivery note has no event of its own. Its goods leaving the depot is one, and so is
    // the cost that a van's sale receives once it reaches the office.
    known('inventory.operation.validated.v1', async (w, { operationType, valuedType }, event) => {
      if (operationType !== 'SALE_ISSUE' && valuedType !== 'SALE_ISSUE') return;
      const documentId = await salesDocumentOf(w.tx, w.company, event.aggregateId);
      if (documentId) await lookAtSale(w, documentId);
    }),
    known('treasury.instrument.changed.v1', async (w, check, event) => {
      const { direction, toStatus, instrumentId, partnerName, amount } = check;
      if (direction !== 'RECEIVED' || toStatus !== 'IMPAYE') return;
      if (!reaches(w.rule('BOUNCED_CHECK'), amount)) return;
      const number = check.number ?? '';
      await w.tell({
        facts: { code: 'BOUNCED_CHECK', data: { instrumentId, number, partnerName, amount } },
        // A check can be presented again, and bounce again.
        key: event.id,
        entity: { type: 'payment_instrument', id: instrumentId },
      });
    }),
    known('treasury.day.closed.v1', async (w, day, event) => {
      const { accountName, date, counted, difference, isRounding } = day;
      if (
        !isRounding &&
        !D(difference).eq(ZERO) &&
        reaches(w.rule('CASH_DIFFERENCE'), difference)
      ) {
        await w.tell({
          facts: { code: 'CASH_DIFFERENCE', data: { accountName, date, counted, difference } },
          key: event.aggregateId,
          entity: { type: 'daily_closing', id: event.aggregateId },
        });
      }
      await closeOfDay(deps, w, date);
    }),
    known('treasury.cash.counted.v1', async (w, count, event) => {
      const { accountName, date, counted, difference, isRounding } = count;
      if (isRounding || !reaches(w.rule('CASH_DIFFERENCE'), difference)) return;
      await w.tell({
        facts: { code: 'CASH_DIFFERENCE', data: { accountName, date, counted, difference } },
        key: event.aggregateId,
        entity: { type: 'treasury_transaction', id: event.aggregateId },
      });
    }),
    on('audit.chain.broken.v1', chainBroken, async (w, { chainId, findings }) => {
      await w.tell({
        facts: { code: 'INTEGRITY', data: { findings } },
        key: `${chainId}:${w.today}`,
        entity: { type: 'isca_chain', id: chainId },
      });
    }),
  ];
}
