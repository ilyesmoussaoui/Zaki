import type { Database, TenantTx } from '../../platform/database/index.js';
import type { ValidationScope } from '../../platform/kernel/index.js';
import type { AuditIsca } from '../audit-isca/index.js';
import type { Exact } from '../catalog-colisage/index.js';
import type { FiscalDz } from '../fiscal-dz/index.js';
import type { LotQuantity } from './contract.js';

/**
 * Chooses the lots of an issue when the caller chose none, first expired first out. Implemented by
 * the batch module. Without it, goods leave without a lot.
 */
export interface LotAllocator {
  allocate(
    tx: TenantTx,
    v: ValidationScope,
    need: { readonly warehouseId: string; readonly productId: string; readonly quantity: Exact },
  ): Promise<readonly LotQuantity[] | null>;
}

export interface InventoryDeps {
  readonly db: Database;
  readonly audit: AuditIsca;
  readonly fiscal: Pick<FiscalDz, 'allocateNumber'>;
  readonly lots?: LotAllocator;
}
