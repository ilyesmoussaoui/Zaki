import type { ClientTerms } from '../catalog-colisage/index.js';

/** For the catalogue, which sits below this module: the price tier a client buys at. */
export const clientTerms: ClientTerms = {
  async read(tx, { dossierId }, clientId) {
    if (dossierId === null) return null;
    return tx.customerAccount.findFirst({
      where: { dossierId, partnerId: clientId },
      select: { priceTierId: true },
    });
  },
};
