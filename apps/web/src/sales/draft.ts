import { api, ApiError, type ApiClient, type BodyOf } from '@zaki/contracts';
import { add, isZero } from '../decimal.js';
import { inputOf } from '../packaging/index.js';
import { AutosaveStore, type Saved } from '../shared/autosave.js';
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
  readonly packagingLabelAr: string | null;
  readonly unitFactor: string;
  readonly quantity: string;
  /** Only when it was typed. Otherwise the server gives the client's price. */
  readonly unitPriceHt?: string | undefined;
  /** No price list knows these goods: the line waits here until a price is typed. */
  readonly needsPrice?: boolean | undefined;
  readonly discountRate?: string | undefined;
  readonly tvaCode?: string | undefined;
  readonly warehouseId?: string | undefined;
  readonly isFreeGoods: boolean;
  /** On goods that a promotion gives. The server works them out again on every save. */
  readonly promotionId?: string | undefined;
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

export interface DraftState extends Saved<SalesDocument> {
  readonly type: DocumentType;
  readonly client: DraftClient | null;
  /** Typed since the last save. */
  readonly header: HeaderChange;
  readonly lines: readonly DraftLine[];
  /** What the server worked out for each line, by the key of the line. */
  readonly figures: ReadonlyMap<string, SalesLine>;
}

let counter = 0;
export const newKey = (): string => `l${++counter}`;

/** Given by a promotion on this paper. Goods given on an earlier paper only come along. */
const isGift = (
  line: Pick<SalesLine, 'isFreeGoods' | 'promotionId' | 'sourceLineId'>,
): line is SalesLine & { promotionId: string } =>
  line.isFreeGoods && line.promotionId !== null && line.sourceLineId === null;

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
    packagingLabelAr: line.packagingLabelAr,
    unitFactor: line.unitFactor,
    quantity: line.quantity,
    unitPriceHt: typedPrice ? line.unitPriceHt : undefined,
    discountRate: line.isFreeGoods || isZero(line.discountRate) ? undefined : line.discountRate,
    tvaCode: line.productId === null ? line.tvaCode : undefined,
    warehouseId: line.warehouseId ?? undefined,
    isFreeGoods: line.isFreeGoods,
    promotionId: isGift(line) ? line.promotionId : undefined,
    sourceLineId: line.sourceLineId ?? undefined,
  };
}

function linesFrom(document: SalesDocument): DraftLine[] {
  const lines: DraftLine[] = [];
  for (const line of document.lines) {
    const draft = lineFrom(line);
    const earnedBy = isGift(line)
      ? // The server puts them right under the line that earned them.
        lines.findLast((other) => !other.isFreeGoods)
      : draft.isFreeGoods && draft.sourceLineId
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
    ...(document.packagingDepositsTyped
      ? { packagingDeposits: inputOf(document.packagingDeposits) }
      : {}),
  };
}

export const lacksPrice = (line: DraftLine): boolean =>
  line.needsPrice === true && line.unitPriceHt === undefined;

/** The server refuses a line it has no price for, so such a line does not hold up the others. */
const priced = (lines: readonly DraftLine[]): DraftLine[] => {
  const waiting = new Set(lines.filter(lacksPrice).map(({ key }) => key));
  return lines.filter(({ key, bonusOf }) => !waiting.has(key) && !waiting.has(bonusOf ?? ''));
};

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
  ...(line.isFreeGoods
    ? { isFreeGoods: true, ...(line.promotionId ? { promotionId: line.promotionId } : {}) }
    : {}),
});

/**
 * The server's lines, by the key of ours. The promotion's gifts are counted apart: for a moment
 * one side may know a gift that the other does not, and the lines below must not slide.
 */
function figuresOf(lines: readonly DraftLine[], document: SalesDocument) {
  const typed = document.lines.filter((line) => !isGift(line));
  const gifts = document.lines.filter(isGift);
  return new Map(
    lines.flatMap((line) => {
      const figures = line.promotionId ? gifts.shift() : typed.shift();
      return figures ? [[line.key, figures] as const] : [];
    }),
  );
}

const blank = (type: DocumentType): DraftState => ({
  type,
  client: null,
  header: {},
  lines: [],
  document: null,
  figures: new Map(),
  pending: false,
  error: null,
});
function opened(document: SalesDocument): DraftState {
  const lines = linesFrom(document);
  return {
    ...blank(document.type),
    client: { id: document.clientId, name: document.clientName, nameAr: document.clientNameAr },
    lines,
    document,
    figures: figuresOf(lines, document),
  };
}

export class DraftStore extends AutosaveStore<SalesDocument, DraftState> {
  readonly #call: ApiClient;
  readonly #onSaved: (document: SalesDocument) => void;

  constructor(
    call: ApiClient,
    start: DocumentType | SalesDocument,
    onSaved: (document: SalesDocument) => void,
  ) {
    super(typeof start === 'string' ? blank(start) : opened(start));
    this.#call = call;
    this.#onSaved = onSaved;
  }

  setHeader(change: HeaderChange) {
    this.touch({ header: { ...this.snapshot().header, ...change } });
  }
  /** Another client has other terms and other prices: the typed ones no longer mean anything. */
  setClient(client: DraftClient) {
    const { document, header, lines } = this.snapshot();
    const kept: HeaderChange = { ...header };
    if (document) Object.assign(kept, { dueDate: undefined, paymentTerms: undefined });
    this.touch({
      client,
      header: kept,
      lines: lines.map((line) =>
        line.productId === null || line.sourceLineId
          ? line
          : { ...line, unitPriceHt: undefined, needsPrice: undefined },
      ),
    });
  }
  insert(line: DraftLine, after?: string) {
    const { lines } = this.snapshot();
    const at = after === undefined ? -1 : lines.findIndex((other) => other.key === after);
    this.touch({
      lines: at < 0 ? [...lines, line] : [...lines.slice(0, at + 1), line, ...lines.slice(at + 1)],
    });
  }
  update(key: string, change: Partial<Omit<DraftLine, 'key'>>) {
    this.touch({
      lines: this.snapshot().lines.map((line) =>
        line.key === key ? { ...line, ...change } : line,
      ),
    });
  }
  /** Free goods leave with the line that earned them. */
  remove(key: string) {
    this.touch({
      lines: this.snapshot().lines.filter((line) => line.key !== key && line.bonusOf !== key),
    });
  }

  protected ready({ client }: DraftState): boolean {
    return client !== null;
  }
  protected saved(document: SalesDocument) {
    this.#onSaved(document);
  }
  protected override mend(error: unknown, sent: DraftState): Partial<DraftState> | null {
    if (!(error instanceof ApiError)) return null;
    const asked = priced(sent.lines);
    const fields = error.problem.fields ?? [];
    const keys = new Set(
      fields.flatMap(({ path, code }) => {
        const at = code === 'no_price' ? /^lines\.(\d+)\./.exec(path)?.[1] : undefined;
        return at === undefined ? [] : [asked[Number(at)]?.key];
      }),
    );
    if (keys.size === 0 || keys.size < fields.length) return null;
    return {
      lines: this.snapshot().lines.map((line) =>
        keys.has(line.key) ? { ...line, needsPrice: true } : line,
      ),
    };
  }
  protected absorb(answer: SalesDocument, sent: DraftState, current: boolean) {
    return {
      // Kept while something newer was typed meanwhile: it goes with the next save.
      ...(current ? { header: {} } : {}),
      figures: figuresOf(priced(sent.lines), answer),
    };
  }

  protected send({ client, document, header, lines, type }: DraftState): Promise<SalesDocument> {
    const body = {
      ...(document ? headerFrom(document) : {}),
      ...header,
      // A new way of discounting replaces the other one.
      ...('globalDiscountRate' in header ? { globalDiscountAmount: undefined } : {}),
      ...('globalDiscountAmount' in header ? { globalDiscountRate: undefined } : {}),
      clientId: client?.id ?? '',
      lines: priced(lines).map(toInput),
    };
    if (document) {
      return this.#call(api.salesDocuments.save, {
        params: { id: document.id },
        body: { ...body, version: document.version },
      });
    }
    // An avoir starts from its invoice, never from a blank paper.
    if (type === 'AVOIR') throw new Error('An avoir starts from its invoice');
    return this.#call(api.salesDocuments.create, { body: { ...body, type } });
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
