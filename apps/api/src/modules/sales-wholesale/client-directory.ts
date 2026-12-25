import type { ClientDirectory } from '../fiscal-dz/index.js';
import { verificationState } from './domain/verification.js';
import { checksOf } from './repository/clients.js';

/** For tax returns: who a client is today, and whether the numbers on file were checked. */
export const clientDirectory: ClientDirectory = async (tx, partnerIds, now) => {
  const [partners, checks] = [
    await tx.partner.findMany({
      where: { id: { in: [...partnerIds] } },
      select: { id: true, legalName: true, nif: true, rc: true, ai: true, address: true },
    }),
    await checksOf(tx, partnerIds),
  ];
  return new Map(
    partners.map(({ id, legalName, ...identity }) => {
      const own = checks.get(id) ?? [];
      return [
        id,
        {
          name: legalName,
          ...identity,
          nifState: verificationState(own, 'NIF', identity.nif, now),
          rcState: verificationState(own, 'RC', identity.rc, now),
        },
      ];
    }),
  );
};
