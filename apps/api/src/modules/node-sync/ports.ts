import type { KeyObject } from 'node:crypto';
import type { Cache } from '../../platform/cache/index.js';
import type { Database, PlatformTx, TenantTx } from '../../platform/database/index.js';
import type { DossierContext } from '../../platform/kernel/index.js';
import type { ObjectStore } from '../../platform/storage/index.js';
import type { CloudEntitlements, LocalEntitlements, TrustedKeys } from '../entitlements/index.js';
import type { BundleSigner } from './domain/bundle.js';
import type { NodeFolder } from './node-folder.js';

export interface CloudDeps {
  readonly db: Database;
  readonly cache: Cache;
  readonly store: ObjectStore;
  readonly signer: BundleSigner;
  readonly entitlements: Pick<CloudEntitlements, 'issueLicense' | 'refreshLicense'>;
  readonly version: string;
}

/**
 * Ends the series and the chain of the machine that wrote for this company before. Joined from
 * audit-isca and fiscal-dz in app.ts.
 */
export type TakeOver = (
  tx: TenantTx,
  ctx: Omit<DossierContext, 'entitlements'>,
  from: { readonly nodeId: string; readonly reason: 'RESTORED' | 'MOVED' },
) => Promise<void>;

/** Who this server is, once it is activated. */
export interface ServerIdentity {
  readonly tenantId: string;
  readonly nodeId: string;
  /** Raw Ed25519 key, base64url. */
  readonly publicKey: string;
  readonly privateKey: KeyObject;
}

export interface LocalDeps {
  readonly db: Database;
  readonly store: ObjectStore;
  readonly storagePath: string;
  readonly folder: NodeFolder;
  readonly cloudUrl: string | null;
  readonly version: string;
  readonly keys: TrustedKeys;
  readonly fetch?: typeof fetch;
}

/** What a new company needs before its first sale. Joined from the modules that own it. */
export type ProvisionCompany = (
  tx: PlatformTx,
  company: { readonly tenantId: string; readonly dossierId: string; readonly now: Date },
) => Promise<void>;

export interface ActiveDeps extends LocalDeps {
  readonly identity: ServerIdentity;
  readonly entitlements: Pick<LocalEntitlements, 'installLicense'>;
  readonly provisionCompany: ProvisionCompany;
}

export interface SetupDeps extends LocalDeps {
  /** What a server that knows its key and its customer can do. Built by app.ts. */
  readonly forServer: (identity: ServerIdentity) => {
    readonly entitlements: Pick<LocalEntitlements, 'installLicense'>;
    readonly takeOver: TakeOver;
  };
}
