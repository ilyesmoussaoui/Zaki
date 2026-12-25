import type { Database } from '../../platform/database/index.js';
import type { Files } from '../../platform/storage/index.js';
import type { Evidence } from '../audit-isca/index.js';
import type { FiscalDz } from '../fiscal-dz/index.js';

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
