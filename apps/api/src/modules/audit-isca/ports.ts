import type { KeyObject } from 'node:crypto';
import type { Finding } from '@zaki/fiscal-engine';
import type { Database, TenantTx } from '../../platform/database/index.js';
import type { ObjectStore } from '../../platform/storage/index.js';
import type { ChainSerializer } from './contract.js';

/** Which server this is. A company's records are only validated by its home node. */
export type OwnNode =
  { readonly kind: 'CLOUD' } | { readonly kind: 'LOCAL_SERVER'; readonly nodeId: string };

export interface Deps {
  readonly db: Database;
  /** Where the publisher's signed commitments are. */
  readonly store: Pick<ObjectStore, 'get'>;
  readonly own: OwnNode;
  /** Signs seals. The key pair of this server's node. */
  readonly sealKey: KeyObject;
  /** One per record type, from the module that owns the rows. */
  readonly serializers: readonly ChainSerializer[];
  /** Published legal rulesets whose content no longer matches their hash. From fiscal-dz. */
  readonly rulesetDefects: (tx: TenantTx) => Promise<Finding[]>;
  /** Customers whose companies this server looks after. */
  readonly tenants: () => Promise<readonly string[]>;
  /** Events carry no time of their own. */
  readonly clock: () => Date;
}
