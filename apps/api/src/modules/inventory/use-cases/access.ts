import type { TenantTx } from '../../../platform/database/index.js';
import { AppError } from '../../../platform/kernel/index.js';

export interface Access {
  readonly canIssue: boolean;
  readonly canReceive: boolean;
}
/**
 * Null: every warehouse of the company. Owners are never limited, whatever the rows say. Someone
 * who works in two companies may be limited in one of them only, so each is read alone.
 */
export async function accessOf(
  tx: TenantTx,
  { dossierId, userId }: { readonly dossierId: string; readonly userId: string | null },
): Promise<ReadonlyMap<string, Access> | null> {
  if (userId === null) return null;
  const rows = await tx.userWarehouseAccess.findMany({
    where: { userId, dossierId, user: { isTenantOwner: false } },
    select: { warehouseId: true, canIssue: true, canReceive: true },
  });
  return rows.length === 0 ? null : new Map(rows.map((row) => [row.warehouseId, row]));
}

/** `resource.not_found` for a warehouse the user cannot see, `forbidden` for a missing right. */
export async function requireAccess(
  tx: TenantTx,
  at: { readonly dossierId: string; readonly userId: string | null },
  needs: readonly { readonly warehouseId: string; readonly right: keyof Access | null }[],
): Promise<void> {
  const access = await accessOf(tx, at);
  const ids = [...new Set(needs.map((need) => need.warehouseId))];
  const open = await tx.warehouse.findMany({
    where: { id: { in: ids }, dossierId: at.dossierId, kind: { not: 'TRANSIT' } },
    select: { id: true, code: true, archivedAt: true },
  });
  const known = new Map(open.map((row) => [row.id, row]));
  for (const { warehouseId, right } of needs) {
    const row = known.get(warehouseId);
    const mine = access?.get(warehouseId);
    if (!row || (access && !mine)) throw new AppError('resource.not_found');
    const params = { warehouse: row.code };
    if (row.archivedAt) throw new AppError('inventory.warehouse_archived', { params });
    if (right !== null && mine && !mine[right]) {
      throw new AppError('inventory.warehouse_forbidden', { params });
    }
  }
}
