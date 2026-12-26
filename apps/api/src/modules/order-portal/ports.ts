import type { FileAnswer } from '@zaki/contracts';
import type { Cache } from '../../platform/cache/index.js';
import type { Database } from '../../platform/database/index.js';
import type { DossierContext, SnapshotProvider } from '../../platform/kernel/index.js';
import type { Files } from '../../platform/storage/index.js';
import type { Hasher } from '../auth-rbac/index.js';
import type { Catalog } from '../catalog-colisage/index.js';
import type { Inventory } from '../inventory/index.js';
import type { Partners } from '../partners/index.js';
import type { OrderDesk } from '../sales-wholesale/index.js';

export interface OrderPortalDeps {
  readonly db: Database;
  readonly cache: Cache;
  readonly files: Pick<Files, 'read'>;
  readonly snapshots: SnapshotProvider;
  readonly hasher: Hasher;
  readonly catalog: Pick<Catalog, 'shelf' | 'shelfFamilies' | 'tariffsFor'>;
  readonly inventory: Pick<Inventory, 'available' | 'defaultWarehouse'>;
  readonly partners: Pick<Partners, 'summaries' | 'search'>;
  readonly desk: OrderDesk;
  /** The copy of an invoice, once it is known to be the client's. */
  readonly invoiceCopy: (
    d: DossierContext,
    documentId: string,
    locale: 'fr' | 'ar',
  ) => Promise<FileAnswer>;
  /** Where the portal is reached: `https://zaki.example`. */
  readonly publicUrl: string;
}
