import type { SnapshotProvider } from '../../platform/kernel/index.js';
import type { Database } from '../../platform/database/index.js';
import type { Log } from '../../platform/outbox/index.js';
import type { Files } from '../../platform/storage/index.js';
import type { Evidence } from '../audit-isca/index.js';
import type { FiscalDz } from '../fiscal-dz/index.js';
import type { Partners } from '../partners/index.js';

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

export interface Deps {
  readonly db: Database;
  readonly files: Files;
  readonly evidence: Evidence;
  readonly fiscal: Pick<FiscalDz, 'rulesetById'>;
  /** Null where no PDF service runs. The pack then holds the same pages as HTML. */
  readonly pdf:
    ((page: { readonly html: string; readonly title: string }) => Promise<Uint8Array>) | null;
  /** Fonts as data URIs, for the PDF pages. */
  readonly fonts: () => string;
  /** Of the running software, printed in the pack. */
  readonly version: string;
}
