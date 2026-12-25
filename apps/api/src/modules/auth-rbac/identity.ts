import {
  isOpen,
  PERMISSION_KEYS,
  PERMISSIONS,
  type EntitlementSnapshot,
  type api,
  type PermissionDefinition,
  type PermissionKey,
} from '@zaki/contracts';
import type { TenantTx } from '../../platform/database/index.js';
import type { TenantIdentity } from '../../platform/kernel/index.js';
import { accessOf } from './domain/roles.js';
import { listDossiers, type DossierRow, type UserRow } from './repository.js';

type Me = api.Me;

/** The rights of a signed-in user, company by company, as the kernel's guards need them. */
export function identityOf(
  user: UserRow,
  sessionId: string,
  dossiers: readonly DossierRow[],
): TenantIdentity {
  const access = accessOf(user.userRoles);
  const visible = dossiers.filter((d) => access.seesDossier(d.id));
  return {
    tenantId: user.tenantId,
    userId: user.id,
    username: user.username,
    sessionId,
    locale: user.locale,
    isTenantOwner: access.isOwner,
    mustChangePassword: user.mustChangePassword,
    dossiers: new Map(
      visible.map((d) => [d.id, new Set(PERMISSION_KEYS.filter((key) => access.can(key, d.id)))]),
    ),
    defaultDossierId: visible[0]?.id ?? null,
    impersonation: null,
  };
}

/** What the screens show. Permissions of a module that is off are left out, as if unknown. */
export async function describeMe(
  tx: TenantTx,
  identity: TenantIdentity,
  user: Pick<UserRow, 'fullName' | 'fullNameAr' | 'locale' | 'preferences'>,
  snapshot: EntitlementSnapshot,
): Promise<Me> {
  const tenant = await tx.tenant.findFirstOrThrow({
    where: { id: identity.tenantId },
    select: { id: true, slug: true, displayName: true },
  });
  const open = (key: PermissionKey): boolean => {
    const definition: PermissionDefinition = PERMISSIONS[key];
    return isOpen({ module: definition.module }, snapshot) && isOpen(definition.gate, snapshot);
  };
  return {
    user: {
      id: identity.userId,
      username: identity.username,
      fullName: user.fullName,
      fullNameAr: user.fullNameAr,
      locale: user.locale,
      isTenantOwner: identity.isTenantOwner,
      mustChangePassword: identity.mustChangePassword,
      preferences: preferencesOf(user.preferences),
    },
    tenant,
    dossiers: (await listDossiers(tx)).flatMap((dossier) => {
      const held = identity.dossiers.get(dossier.id);
      return held ? [{ ...dossier, permissions: [...held].filter(open) }] : [];
    }),
    impersonation: identity.impersonation && {
      agent: identity.impersonation.agent,
      reason: identity.impersonation.reason,
      expiresAt: identity.impersonation.expiresAt.toISOString(),
    },
  };
}

export function preferencesOf(stored: unknown): Me['user']['preferences'] {
  // The column only ever receives a record already checked by the endpoint's schema.
  return stored !== null && typeof stored === 'object' && !Array.isArray(stored)
    ? (stored as Me['user']['preferences'])
    : {};
}
