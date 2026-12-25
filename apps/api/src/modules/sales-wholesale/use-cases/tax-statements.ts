import type { TenantTx } from '../../../platform/database/index.js';
import type { ClientDirectory, DeclarationProbe } from '../../fiscal-dz/index.js';
import { toDbDate } from '../domain/calendar.js';
import { verificationState } from '../domain/verification.js';
import { checksOf } from '../repository/clients.js';

/** Who the clients of a yearly statement are today, and whether their numbers were checked. */
export const clientDirectory: ClientDirectory = async (tx, partnerIds, now) => {
  const ids = [...partnerIds];
  const rows = await tx.partner.findMany({
    where: { id: { in: ids } },
    select: { id: true, legalName: true, nif: true, rc: true, ai: true, address: true },
  });
  const checks = await checksOf(tx, ids);
  return new Map(
    rows.map(({ id, legalName, ...row }) => {
      const mine = checks.get(id) ?? [];
      return [
        id,
        {
          name: legalName,
          ...row,
          nifState: verificationState(mine, 'NIF', row.nif, now),
          rcState: verificationState(mine, 'RC', row.rc, now),
        },
      ];
    }),
  );
};

/** Goods delivered in the period owe their TVA, although no invoice says so yet. */
export const uninvoicedDeliveries: DeclarationProbe = async (
  tx: TenantTx,
  { dossierId, from, to },
) => {
  const period = { gte: toDbDate(from), lte: toDbDate(to) };
  const count = await tx.salesDocument.count({
    where: {
      dossierId,
      type: 'BL',
      status: 'VALIDATED',
      fulfilmentStatus: { not: 'COMPLETE' },
      OR: [{ deliveryDate: period }, { deliveryDate: null, issueDate: period }],
    },
  });
  return count === 0
    ? []
    : [{ code: 'UNINVOICED_DELIVERIES', severity: 'WARNING', count, params: {} }];
};
