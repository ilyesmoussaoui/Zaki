import type { SnapshotProvider } from '../../../platform/kernel/index.js';
import type { Database } from '../../../platform/database/index.js';
import type { Log } from '../../../platform/outbox/index.js';
import type { Partners } from '../../partners/index.js';

/** The accounts of this installation. Null: that way of sending is not offered. */
export interface Messaging {
  readonly telegram: { readonly token: string; readonly url: string } | null;
  readonly whatsapp: {
    readonly token: string;
    readonly phoneNumberId: string;
    readonly url: string;
  } | null;
  /** A customer's own server may call a machine of its own network. The cloud may not. */
  readonly privateAddresses: boolean;
}

export interface OwnerDeps {
  readonly db: Database;
  readonly partners: Partners;
  readonly snapshots: SnapshotProvider;
  readonly messaging: Messaging;
  /** Signs webhooks. */
  readonly signingKey: Buffer;
  readonly log: Log;
  readonly clock: () => Date;
}
