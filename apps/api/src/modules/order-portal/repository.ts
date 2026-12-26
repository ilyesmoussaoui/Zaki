import type { Prisma, TenantTx } from '../../platform/database/index.js';

export interface PortalRules {
  readonly acceptsOrders: boolean;
  readonly showsAvailability: boolean;
  readonly minimumOrderHt: string | null;
  readonly welcomeFr: string | null;
  readonly welcomeAr: string | null;
  readonly hiddenFamilyIds: readonly string[];
  /** 0 until something is saved. */
  readonly version: number;
}

export async function readSettings(tx: TenantTx, dossierId: string): Promise<PortalRules> {
  const row = await tx.portalSettings.findFirst({ where: { dossierId } });
  const hidden = await tx.portalHiddenFamily.findMany({
    where: { dossierId },
    orderBy: { familyId: 'asc' },
    select: { familyId: true },
  });
  return {
    acceptsOrders: row?.acceptsOrders ?? true,
    showsAvailability: row?.showsAvailability ?? true,
    minimumOrderHt: row?.minimumOrderHt?.toFixed(4) ?? null,
    welcomeFr: row?.welcomeFr ?? null,
    welcomeAr: row?.welcomeAr ?? null,
    hiddenFamilyIds: hidden.map(({ familyId }) => familyId),
    version: row?.version ?? 0,
  };
}

const withInvitation = {
  portalInvitations: {
    where: { usedAt: null, cancelledAt: null },
    orderBy: { expiresAt: 'desc' },
    take: 1,
  },
} satisfies Prisma.PortalUserInclude;
export type PersonRow = Prisma.PortalUserGetPayload<{ include: typeof withInvitation }>;

export const findPerson = (
  tx: TenantTx,
  dossierId: string,
  id: string,
): Promise<PersonRow | null> =>
  tx.portalUser.findFirst({ where: { id, dossierId }, include: withInvitation });

export async function listPeople(
  tx: TenantTx,
  dossierId: string,
  filter: {
    readonly clientId?: string | undefined;
    readonly q?: string | undefined;
    /** Clients whose name matches `q`. */
    readonly clientIds: readonly string[];
    readonly after?: readonly [name: string, id: string] | undefined;
    readonly take: number;
  },
): Promise<PersonRow[]> {
  const contains = { contains: filter.q ?? '', mode: 'insensitive' as const };
  return tx.portalUser.findMany({
    where: {
      dossierId,
      ...(filter.clientId && { partnerId: filter.clientId }),
      AND: [
        filter.q
          ? {
              OR: [
                { fullName: contains },
                { email: contains },
                { phone: { contains: filter.q.replace(/\s/g, '').replace(/^0/, '') } },
                { partnerId: { in: [...filter.clientIds] } },
              ],
            }
          : {},
        filter.after
          ? {
              OR: [
                { fullName: { gt: filter.after[0] } },
                { fullName: filter.after[0], id: { gt: filter.after[1] } },
              ],
            }
          : {},
      ],
    },
    orderBy: [{ fullName: 'asc' }, { id: 'asc' }],
    take: filter.take,
    include: withInvitation,
  });
}

export async function endSessions(
  tx: TenantTx,
  portalUserId: string,
  now: Date,
  except?: string,
): Promise<void> {
  await tx.portalSession.updateMany({
    where: { portalUserId, revokedAt: null, ...(except && { id: { not: except } }) },
    data: { revokedAt: now },
  });
}
