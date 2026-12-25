import type { TenantTx } from '../../../platform/database/index.js';
import type { Collections } from '../contract.js';
import { byDate, isoDate } from './convert.js';

/** A check given to a supplier has paid something, like a check that the bank paid. */
const MONEY = { in: ['ENCAISSE', 'ENDOSSE'] as ('ENCAISSE' | 'ENDOSSE')[] };

export const collections: Omit<Collections, 'payExpense'> = {
  async collectedOn(tx, { dossierId }, paymentIds) {
    const rows = await tx.payment.findMany({
      where: { dossierId, id: { in: [...paymentIds] }, status: 'VALIDATED' },
      select: {
        id: true,
        paymentDate: true,
        paymentInstruments: {
          where: { direction: 'RECEIVED' },
          select: {
            status: true,
            instrumentEvents: {
              where: { toStatus: MONEY },
              orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
              take: 1,
              select: { eventDate: true, toStatus: true },
            },
          },
        },
      },
    });
    return new Map(
      rows.map((row) => {
        const [check] = row.paymentInstruments;
        if (!check) return [row.id, isoDate(row.paymentDate)];
        const [event] = check.instrumentEvents;
        return [row.id, event?.toStatus === check.status ? isoDate(event.eventDate) : null];
      }),
    );
  },

  async checksCollected(tx: TenantTx, { dossierId }, { from, to }) {
    const rows = await tx.paymentInstrument.findMany({
      where: {
        dossierId,
        direction: 'RECEIVED',
        status: MONEY,
        paymentId: { not: null },
        instrumentEvents: { some: { toStatus: MONEY, eventDate: byDate(from, to) ?? {} } },
      },
      select: { paymentId: true },
    });
    return rows.flatMap((row) => row.paymentId ?? []);
  },

  async reversedPayments(tx, { dossierId }, paymentIds) {
    const rows = await tx.treasuryTransaction.findMany({
      where: { dossierId, paymentId: { in: [...paymentIds] }, reversesId: { not: null } },
      select: { paymentId: true },
    });
    return new Set(rows.flatMap((row) => row.paymentId ?? []));
  },
};
