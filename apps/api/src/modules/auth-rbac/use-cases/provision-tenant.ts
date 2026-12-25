import { SYSTEM_ROLES, type Locale } from '@zaki/contracts';
import type { PlatformTx } from '../../../platform/database/index.js';
import { normalizeSecret, passwordWeakness, temporaryPassword } from '../domain/secrets-policy.js';
import { invalidField } from '../failures.js';
import type { AuthDeps } from '../ports.js';
import { temporaryPasswordExpiry } from './users.js';

export interface NewTenantOwner {
  readonly fullName: string;
  readonly username: string;
  readonly email?: string | null | undefined;
  readonly phone?: string | null | undefined;
  readonly locale?: Locale | undefined;
  /** Generated when absent. */
  readonly temporaryPassword?: string | undefined;
}

/**
 * Gives a new tenant its default roles and its first owner. Runs in the caller's transaction,
 * after `db.setTenant`. The returned password is shown once and exists nowhere else.
 */
export async function provisionTenant(
  deps: Pick<AuthDeps, 'hasher'>,
  tx: PlatformTx,
  input: { readonly tenantId: string; readonly now: Date; readonly owner: NewTenantOwner },
): Promise<{ userId: string; temporaryPassword: string }> {
  const { tenantId, now, owner } = input;
  const username = owner.username.trim().toLowerCase();
  const secret = normalizeSecret(owner.temporaryPassword ?? temporaryPassword());
  const weakness = passwordWeakness(secret, [username]);
  if (weakness) throw invalidField('temporaryPassword', `password.${weakness}`);
  const passwordHash = await deps.hasher.hash(secret);

  await tx.role.createMany({
    data: Object.entries(SYSTEM_ROLES).map(([code, role]) => ({
      tenantId,
      code,
      nameFr: role.fr,
      nameAr: role.ar,
      isSystem: true,
      createdAt: now,
    })),
  });
  const ownerRole = await tx.role.findFirstOrThrow({ where: { tenantId, code: 'OWNER' } });
  const user = await tx.user.create({
    data: {
      tenantId,
      username,
      fullName: owner.fullName,
      email: owner.email ?? null,
      phone: owner.phone ?? null,
      ...(owner.locale ? { locale: owner.locale } : {}),
      passwordHash,
      tempPasswordExpiresAt: temporaryPasswordExpiry(now),
      isTenantOwner: true,
      createdAt: now,
    },
  });
  await tx.userRole.create({ data: { tenantId, userId: user.id, roleId: ownerRole.id } });
  return { userId: user.id, temporaryPassword: secret };
}
