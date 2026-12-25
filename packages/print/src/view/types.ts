import type { PrintMessageKey } from '../messages.js';
import type { DocumentRef } from '../model/index.js';
import type { PrintedProof } from '../proof.js';
import type { ViewObject } from '../template/render.js';

export interface DocumentView {
  readonly title: string;
  /** `null` on a draft. */
  readonly number: string | null;
  /** Token name of the document's paper colour, see docs/design/README.md. */
  readonly paperColour: 'devis' | 'bc' | 'bl' | 'sheet' | 'avoir' | 'transfert';
  readonly proof: PrintedProof | null;
  readonly isDraft: boolean;
  readonly cancelledBy: DocumentRef | null;
  readonly cancelledMark: 'cancelledFacture' | 'cancelledOther';
  readonly signatures: readonly PrintMessageKey[];
  /**
   * Fields a template must show whenever they have a value. `a|b` accepts either. `slot.x`
   * is a block this package draws.
   */
  readonly legal: readonly string[];
  readonly view: ViewObject;
}
