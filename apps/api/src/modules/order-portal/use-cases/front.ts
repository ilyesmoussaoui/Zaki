import { isOpen, type portal } from '@zaki/contracts';
import type { z } from 'zod';
import type { TenantTx } from '../../../platform/database/index.js';
import { AppError, type PublicContext } from '../../../platform/kernel/index.js';
import { findCompany, readCompany } from '../../company/index.js';
import type { OrderPortalDeps } from '../ports.js';
import { readSettings } from '../repository.js';

export interface Place {
  readonly tenant: string;
  readonly company?: string | undefined;
}
export interface Door {
  readonly tenantId: string;
  readonly dossierId: string;
}
type FrontView = z.input<typeof portal.portalFront>;
type SupplierView = z.input<typeof portal.portalMe>['supplier'];

/** Whether people may come in. A closed portal and one that never existed look the same. */
export async function isReachable(
  deps: Pick<OrderPortalDeps, 'snapshots'>,
  tenantId: string,
  now: Date,
): Promise<boolean> {
  const rights = await deps.snapshots.current(tenantId, now);
  return isOpen({ module: 'b2b_order_portal' }, rights) && rights.lifecycle !== 'ARCHIVED';
}

/** The company behind an address, or null. */
export async function findDoor(
  deps: OrderPortalDeps,
  place: Place,
  now: Date,
): Promise<Door | null> {
  const tenant = await deps.db.resolveTenant(place.tenant);
  if (!tenant || tenant.status === 'PROSPECT') return null;
  const { tenantId } = tenant;
  if (!(await isReachable(deps, tenantId, now))) return null;
  const company = await deps.db.withTenant({ tenantId }, (tx) => findCompany(tx, place.company));
  return company && { tenantId, dossierId: company.id };
}

async function requireDoor(deps: OrderPortalDeps, place: Place, ctx: PublicContext) {
  const door = await findDoor(deps, place, ctx.now);
  if (!door) throw new AppError('resource.not_found');
  return door;
}

export async function frontOf(tx: TenantTx, door: Door): Promise<FrontView> {
  const company = await readCompany(tx, door);
  const settings = await readSettings(tx, door.dossierId);
  return {
    name: company.tradeName ?? company.legalName,
    nameAr: company.legalNameAr,
    phone: company.phone,
    hasLogo: company.logoFileId !== null,
    welcome: { fr: settings.welcomeFr, ar: settings.welcomeAr },
  };
}

/** The front, with the address that leads back to it. */
export async function supplierOf(tx: TenantTx, door: Door): Promise<SupplierView> {
  const { slug } = await tx.tenant.findFirstOrThrow({
    where: { id: door.tenantId },
    select: { slug: true },
  });
  const { code } = await readCompany(tx, door);
  return { ...(await frontOf(tx, door)), tenant: slug, company: code };
}

export async function front(deps: OrderPortalDeps, place: Place, ctx: PublicContext) {
  const door = await requireDoor(deps, place, ctx);
  return deps.db.withTenant(door, (tx) => frontOf(tx, door));
}

export async function logo(deps: OrderPortalDeps, place: Place, ctx: PublicContext) {
  const door = await requireDoor(deps, place, ctx);
  return deps.db.withTenant(door, async (tx) => {
    const { logoFileId } = await readCompany(tx, door);
    if (logoFileId === null) throw new AppError('resource.not_found');
    return deps.files.read(tx, door.tenantId, logoFileId);
  });
}
