import type { VanReadiness } from '@zaki/contracts';
import type { TenantTx } from '../../../platform/database/index.js';
import { inDossier, type TenantContext } from '../../../platform/kernel/index.js';
import { stopsOf } from '../repository/tours.js';

/** The document that a van of this company hands over, by the rule its phone follows. */
export async function vanDocument(
  tx: TenantTx,
  ctx: TenantContext,
): Promise<VanReadiness['document']> {
  const company = await tx.dossier.findFirstOrThrow({
    where: { id: inDossier(ctx).dossierId },
    select: { vanIssueMode: true, blAuthorizationNo: true, blAuthorizationDate: true },
  });
  if (
    company.vanIssueMode === 'DIRECT_FACTURE' &&
    ctx.entitlements.flags.enable_van_direct_invoicing
  ) {
    return 'FACTURE';
  }
  return company.blAuthorizationNo && company.blAuthorizationDate ? 'BL' : null;
}

export async function readReadiness(
  tx: TenantTx,
  ctx: TenantContext,
  routeId: string | undefined,
): Promise<VanReadiness> {
  const { dossierId } = inDossier(ctx);
  const document = await vanDocument(tx, ctx);
  if (!routeId) return { document, refused: [] };
  const stops = await stopsOf(tx, dossierId, [routeId]);
  const accounts = new Map(
    (
      await tx.customerAccount.findMany({
        where: { dossierId, partnerId: { in: stops.map((stop) => stop.partnerId) } },
        select: { partnerId: true, isRegular: true, isBlocked: true },
      })
    ).map((account) => [account.partnerId, account]),
  );
  const refused = stops.flatMap(({ partner }) => {
    const account = accounts.get(partner.id);
    const isIdentified = partner.rc && partner.nif && partner.nis && partner.address;
    const reason = account?.isBlocked
      ? 'BLOCKED'
      : partner.tvaExempt
        ? 'TVA_EXEMPT'
        : document === 'FACTURE'
          ? partner.kind === 'COMPANY' && !isIdentified && 'IDENTITY_INCOMPLETE'
          : !account?.isRegular && 'NOT_REGULAR';
    return reason
      ? [
          {
            clientId: partner.id,
            name: partner.legalName,
            nameAr: partner.legalNameAr,
            reason,
          } as const,
        ]
      : [];
  });
  return { document, refused };
}
