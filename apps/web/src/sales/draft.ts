import { ApiError, api, type ApiClient, type BodyOf } from '@zaki/contracts';
import { add, isZero } from '../decimal.js';
import type { DocumentType, SalesDocument, SalesLine } from './documents.js';

/**
 * A document being written. What the person types is kept here and sent whole, a moment after
 * each change; every figure on screen comes back from the server, so the screen and the printed
 * paper cannot disagree.
 */

export interface DraftLine {
  readonly key: string;
  readonly productId: string | null;
  readonly sku: string | null;
  readonly name: string;
  readonly nameAr: string | null;
  /** A free-text line keeps its own words; a product line follows the catalogue. */
  readonly description?: string | undefined;
  readonly packagingId?: string | undefined;
  readonly packagingLabel: string | null;
  readonly unitFactor: string;
  readonly quantity: string;
  /** Only when it was typed. Otherwise the server gives the client's price. */
  readonly unitPriceHt?: string | undefined;
  readonly discountRate?: string | undefined;
  readonly tvaCode?: string | undefined;
  readonly warehouseId?: string | undefined;
  readonly isFreeGoods: boolean;
  /** The line that earned these free goods. They follow its quantity. */
  readonly bonusOf?: string | undefined;
  readonly sourceLineId?: string | undefined;
}

type SaveBody = BodyOf<typeof api.salesDocuments.save>;
export type HeaderInput = Omit<SaveBody, 'version' | 'lines'>;
export type HeaderChange = Partial<HeaderInput>;

export interface DraftClient {
  id: string;
  name: string;
  nameAr: string | null;
}

export interface DraftState {
  readonly type: DocumentType;
  readonly client: DraftClient | null;
  /** Typed since the last save. */
  readonly header: HeaderChange;
  readonly lines: readonly DraftLine[];
  /** The last answer of the server. */
  readonly document: SalesDocument | null;
  /** What the server worked out for each line, by the key of the line. */
  readonly figures: ReadonlyMap<string, SalesLine>;
  /** Changes not yet confirmed by the server: the figures on screen are the previous ones. */
  readonly pending: boolean;
  readonly error: unknown;
}

let counter = 0;
export const newKey = (): string => `l${++counter}`;

export function lineFrom(line: SalesLine, key = newKey()): DraftLine {
  const typedPrice =
    line.productId === null ||
    line.sourceLineId !== null ||
    line.warnings.includes('PRICE_OVERRIDDEN');
  return {
    key,
    productId: line.productId,
    sku: line.sku,
    name: line.description,
    nameAr: line.descriptionAr,
    description: line.productId === null ? line.description : undefined,
    packagingId: line.packagingId ?? undefined,
    packagingLabel: line.packagingLabel,
    unitFactor: line.unitFactor,
    quantity: line.quantity,
    unitPriceHt: typedPrice ? line.unitPriceHt : undefined,
    discountRate: line.isFreeGoods || isZero(line.discountRate) ? undefined : line.discountRate,
    tvaCode: line.productId === null ? line.tvaCode : undefined,
    warehouseId: line.warehouseId ?? undefined,
    isFreeGoods: line.isFreeGoods,
    sourceLineId: line.sourceLineId ?? undefined,
  };
}

function linesFrom(document: SalesDocument): DraftLine[] {
  const lines: DraftLine[] = [];
  for (const line of document.lines) {
    const draft = lineFrom(line);
    const earnedBy = draft.isFreeGoods
      ? lines.findLast((other) => !other.isFreeGoods && other.productId === draft.productId)
      : undefined;
    lines.push(earnedBy ? { ...draft, bonusOf: earnedBy.key } : draft);
  }
  return lines;
}

/** The header as the server has it, in the shape it wants it back. */
function headerFrom(document: SalesDocument): HeaderChange {
  return {
    issueDate: document.issueDate,
    dueDate: document.dueDate,
    ...(document.type === 'DEVIS' ? { validUntil: document.validUntil } : {}),
    warehouseId: document.warehouseId ?? undefined,
    paymentTerms: document.paymentTerms ?? undefined,
    ...(isZero(document.globalDiscountRate)
      ? isZero(document.totals.globalDiscount)
        ? {}
        : { globalDiscountAmount: document.totals.globalDiscount }
      : { globalDiscountRate: document.globalDiscountRate }),
    customerOrderRef: document.customerOrderRef,
    deliveryAddress: document.deliveryAddress,
    vehiclePlate: document.vehiclePlate,
    driverName: document.driverName,
    driverIdNumber: document.driverIdNumber,
    notes: document.notes,
    internalNotes: document.internalNotes,
  };
}

const toInput = (line: DraftLine): SaveBody['lines'][number] => ({
  productId: line.productId,
  packagingId: line.packagingId,
  description: line.description,
  quantity: line.quantity,
  unitPriceHt: line.unitPriceHt,
  discountRate: line.discountRate,
  tvaCode: line.tvaCode,
  warehouseId: line.warehouseId,
  sourceLineId: line.sourceLineId,
  // Left out unless true: the field does not exist for a company without the promotion module.
  ...(line.isFreeGoods ? { isFreeGoods: true } : {}),
});

const figuresOf = (lines: readonly DraftLine[], document: SalesDocument) =>
  new Map(
    lines.flatMap((line, index) => {
      const figures = document.lines[index];
      return figures ? [[line.key, figures] as const] : [];
    }),
  );

const SAVE_AFTER_MS = 200;
const RETRY_AFTER_MS = 5000;

export class DraftStore {
  #state: DraftState;
  readonly #call: ApiClient;
  readonly #onSaved: (document: SalesDocument) => void;
  readonly #listeners = new Set<() => void>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running: Promise<void> | null = null;
  /** Counts changes, so an answer to an older text does not pass for the current one. */
  #revision = 0;
  #closed = false;

  constructor(
    call: ApiClient,
    start: DocumentType | SalesDocument,
    onSaved: (document: SalesDocument) => void,
  ) {
    this.#call = call;
    this.#onSaved = onSaved;
    if (typeof start === 'string') {
      this.#state = {
        type: start,
        client: null,
        header: {},
        lines: [],
        document: null,
        figures: new Map(),
        pending: false,
        error: null,
      };
      return;
    }
    const lines = linesFrom(start);
    this.#state = {
      type: start.type,
      client: { id: start.clientId, name: start.clientName, nameAr: start.clientNameAr },
      header: {},
      lines,
      document: start,
      figures: figuresOf(lines, start),
      pending: false,
      error: null,
    };
  }

  subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };
  snapshot = (): DraftState => this.#state;

  #set(change: Partial<DraftState>) {
    this.#state = { ...this.#state, ...change };
    for (const listener of this.#listeners) listener();
  }

  #touch(change: Partial<DraftState>) {
    this.#revision += 1;
    this.#set({ ...change, pending: true, error: null });
    this.#schedule(SAVE_AFTER_MS);
  }
  #schedule(delay: number) {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => {
      // Its error is in the state, where the screen shows it.
      void this.flush().catch(() => undefined);
    }, delay);
  }

  setHeader(change: HeaderChange) {
    this.#touch({ header: { ...this.#state.header, ...change } });
  }
  /** Another client has other terms and other prices: the typed ones no longer mean anything. */
  setClient(client: DraftClient) {
    const { document, header, lines } = this.#state;
    const kept: HeaderChange = { ...header };
    if (document) Object.assign(kept, { dueDate: undefined, paymentTerms: undefined });
    this.#touch({
      client,
      header: kept,
      lines: lines.map((line) =>
        line.productId === null || line.sourceLineId ? line : { ...line, unitPriceHt: undefined },
      ),
    });
  }
  insert(line: DraftLine, after?: string) {
    const { lines } = this.#state;
    const at = after === undefined ? -1 : lines.findIndex((other) => other.key === after);
    this.#touch({
      lines: at < 0 ? [...lines, line] : [...lines.slice(0, at + 1), line, ...lines.slice(at + 1)],
    });
  }
  update(key: string, change: Partial<Omit<DraftLine, 'key'>>) {
    this.#touch({
      lines: this.#state.lines.map((line) => (line.key === key ? { ...line, ...change } : line)),
    });
  }
  /** Free goods leave with the line that earned them. */
  remove(key: string) {
    this.#touch({
      lines: this.#state.lines.filter((line) => line.key !== key && line.bonusOf !== key),
    });
  }

  /** Sends what is not saved yet and returns the document as the server has it. */
  async flush(): Promise<SalesDocument | null> {
    clearTimeout(this.#timer);
    while (this.#state.pending && this.#state.client) {
      this.#running ??= this.#save().finally(() => {
        this.#running = null;
      });
      await this.#running;
    }
    return this.#state.document;
  }

  async #save(): Promise<void> {
    const { client, document, header, lines, type } = this.#state;
    if (!client) return;
    const revision = this.#revision;
    const body = {
      ...(document ? headerFrom(document) : {}),
      ...header,
      // A new way of discounting replaces the other one.
      ...('globalDiscountRate' in header ? { globalDiscountAmount: undefined } : {}),
      ...('globalDiscountAmount' in header ? { globalDiscountRate: undefined } : {}),
      clientId: client.id,
      lines: lines.map(toInput),
    };
    try {
      let answer: SalesDocument;
      if (document) {
        answer = await this.#call(api.salesDocuments.save, {
          params: { id: document.id },
          body: { ...body, version: document.version },
        });
      } else if (type === 'AVOIR') {
        throw new Error('An avoir starts from its invoice');
      } else {
        answer = await this.#call(api.salesDocuments.create, { body: { ...body, type } });
      }
      const current = this.#revision === revision;
      this.#set({
        document: answer,
        // Kept while something newer was typed meanwhile: it goes with the next save.
        header: current ? {} : this.#state.header,
        figures: figuresOf(lines, answer),
        pending: !current,
        error: null,
      });
      this.#onSaved(answer);
    } catch (error) {
      this.#set({ error });
      const reachable = error instanceof ApiError && error.problem.code !== 'server.unavailable';
      if (!reachable && !this.#closed) this.#schedule(RETRY_AFTER_MS);
      throw error;
    }
  }

  /** The screen is leaving: send the last keystrokes, then stop. */
  close() {
    this.#closed = true;
    if (this.#state.pending) void this.flush().catch(() => undefined);
    clearTimeout(this.#timer);
  }
}

/** The line that a second scan of the same goods adds to, instead of opening another. */
export const sameGoods = (
  lines: readonly DraftLine[],
  productId: string,
  packagingId: string,
): DraftLine | undefined =>
  lines.findLast(
    (line) =>
      line.productId === productId &&
      line.packagingId === packagingId &&
      !line.isFreeGoods &&
      line.sourceLineId === undefined,
  );
export const oneMore = (line: DraftLine): string => add(line.quantity, '1');
