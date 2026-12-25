import { api, type ApiClient, type BodyOf } from '@zaki/contracts';
import { add, compare, isZero, multiply, quotient, round } from '../decimal.js';
import { NO_LOT, type LotFields } from '../lots/columns.js';
import { AutosaveStore, type Saved } from '../shared/autosave.js';
import type { Purchase, PurchaseType } from './documents.js';

type Body = BodyOf<typeof api.purchaseDocuments.create>;
type ServerLine = Purchase['lines'][number];

export interface PurchaseDraftLine extends LotFields {
  readonly key: string;
  /** Null for a charge, such as transport. */
  readonly productId: string | null;
  readonly sku: string | null;
  readonly name: string;
  readonly nameAr: string | null;
  readonly packagingId: string | null;
  readonly packFr: string | null;
  readonly packAr: string | null;
  readonly packQuantity: string;
  readonly quantity: string;
  readonly unitPriceHt: string;
  readonly discountRate: string;
  /** Only for a charge: goods follow the catalogue. */
  readonly tvaCode?: string | undefined;
  readonly sourceLineId: string | null;
  /** The product follows lots, so the line needs one before goods enter. */
  readonly tracksLots: boolean;
}

export type PurchaseHeader = Partial<Omit<Body, 'type' | 'supplierId' | 'lines'>>;

export interface PurchaseState extends Saved<Purchase> {
  readonly type: PurchaseType;
  readonly supplier: { id: string; name: string } | null;
  /** The whole header, as it goes to the server. */
  readonly header: PurchaseHeader;
  readonly lines: readonly PurchaseDraftLine[];
  /** What the server worked out for each line, by the key of the line. */
  readonly figures: ReadonlyMap<string, ServerLine>;
}

let counter = 0;
export const newKey = () => `p${++counter}`;

export const lineFrom = (line: ServerLine, key = newKey()): PurchaseDraftLine => ({
  key,
  productId: line.productId,
  sku: line.sku,
  name: line.description,
  nameAr: line.descriptionAr,
  packagingId: line.packagingId,
  packFr: line.packagingNameFr,
  packAr: line.packagingNameAr,
  packQuantity: isZero(line.packagingQuantity)
    ? '1'
    : quotient(line.quantity, line.packagingQuantity),
  quantity: line.packagingQuantity,
  unitPriceHt: line.unitPriceHt,
  discountRate: line.discountRate,
  tvaCode: line.productId === null ? line.tvaCode : undefined,
  sourceLineId: line.sourceLineId,
  tracksLots: line.tracksLots ?? false,
  lotNumber: line.lotNumber,
  productionDate: line.productionDate,
  expiryDate: line.expiryDate,
});

/** The TVA the supplier printed, where it is not the one we compute. */
export const printedTva = (document: Purchase) =>
  document.taxes
    .filter(
      (tax) =>
        compare(tax.tvaAmount, round(quotient(multiply(tax.baseHt, tax.tvaRate), '100'), 2)) !== 0,
    )
    .map(({ tvaCode, tvaAmount }) => ({ tvaCode, tvaAmount }));

export type PackagingInput = NonNullable<Body['packagingDeposits']>;
export const packagingOf = ({ packagingDeposits = [] }: Purchase): PackagingInput =>
  packagingDeposits.map(({ returnableId, quantity, unitDeposit }) => ({
    returnableId,
    quantity,
    unitDeposit,
  }));

const headerFrom = (document: Purchase): PurchaseHeader => {
  const supplierTva = printedTva(document);
  return {
    warehouseId: document.warehouseId,
    supplierNumber: document.supplierNumber,
    supplierDate: document.supplierDate,
    dueDate: document.dueDate,
    expectedOn: document.expectedOn,
    paymentMode: document.paymentMode,
    discountAmount: document.discountAmount,
    notes: document.notes,
    correctsId: document.correctsId,
    returnsGoods: document.returnsGoods,
    ...(supplierTva.length > 0 ? { supplierTva } : {}),
    ...(document.packagingDepositsTyped ? { packagingDeposits: packagingOf(document) } : {}),
  };
};
const figuresOf = (lines: readonly PurchaseDraftLine[], document: Purchase) =>
  new Map(
    lines.flatMap((line, index) => {
      const figures = document.lines[index];
      return figures ? [[line.key, figures] as const] : [];
    }),
  );

function opened(document: Purchase): PurchaseState {
  const lines = document.lines.map((line) => lineFrom(line));
  return {
    type: document.type,
    supplier: { id: document.supplierId, name: document.supplierName },
    header: headerFrom(document),
    lines,
    figures: figuresOf(lines, document),
    document,
    pending: false,
    error: null,
  };
}
const blank = (type: PurchaseType): PurchaseState => ({
  type,
  supplier: null,
  header: {},
  lines: [],
  figures: new Map(),
  document: null,
  pending: false,
  error: null,
});

/** Dates wait for the number of their lot: alone, the server cannot tell which goods they mean. */
const lotOf = ({ lotNumber, productionDate, expiryDate }: PurchaseDraftLine) =>
  lotNumber === undefined
    ? {}
    : lotNumber
      ? { lotNumber, productionDate, expiryDate }
      : { lotNumber };

/** A purchase paper being written. Every figure on screen is the server's. */
export class PurchaseStore extends AutosaveStore<Purchase, PurchaseState> {
  readonly #call: ApiClient;
  readonly #onSaved: (document: Purchase) => void;

  constructor(
    call: ApiClient,
    start: PurchaseType | Purchase,
    onSaved: (document: Purchase) => void,
  ) {
    super(typeof start === 'string' ? blank(start) : opened(start));
    this.#call = call;
    this.#onSaved = onSaved;
  }

  setSupplier(supplier: { id: string; name: string }) {
    this.touch({ supplier });
  }
  setHeader(change: PurchaseHeader) {
    const header = { ...this.snapshot().header, ...change };
    // The printed TVA belonged to the previous total.
    if ('discountAmount' in change) delete header.supplierTva;
    this.touch({ header });
  }
  /** What was counted, or null to work it out from the cartons again. */
  setPackaging(items: PackagingInput | null) {
    const { packagingDeposits: _typed, ...header } = this.snapshot().header;
    this.touch({ header: items ? { ...header, packagingDeposits: items } : header });
  }
  #setLines(lines: readonly PurchaseDraftLine[]) {
    const { supplierTva: _printed, ...header } = this.snapshot().header;
    this.touch({ lines, header });
  }
  insert(line: PurchaseDraftLine) {
    this.#setLines([...this.snapshot().lines, line]);
  }
  /** Another line for the same goods, for what arrived in a second lot. */
  split(key: string, twin: string) {
    this.#setLines(
      this.snapshot().lines.flatMap((line) =>
        line.key === key ? [line, { ...line, key: twin, quantity: '1', ...NO_LOT }] : [line],
      ),
    );
  }
  update(key: string, change: Partial<Omit<PurchaseDraftLine, 'key'>>) {
    this.#setLines(
      this.snapshot().lines.map((line) => (line.key === key ? { ...line, ...change } : line)),
    );
  }
  remove(key: string) {
    this.#setLines(this.snapshot().lines.filter((line) => line.key !== key));
  }

  protected ready({ supplier, lines }: PurchaseState) {
    return supplier !== null && lines.length > 0;
  }
  protected absorb(answer: Purchase, sent: PurchaseState) {
    return { figures: figuresOf(sent.lines, answer) };
  }
  protected saved(document: Purchase) {
    this.#onSaved(document);
  }
  protected send({ type, supplier, header, lines, document }: PurchaseState) {
    const body = {
      ...header,
      discountAmount: header.discountAmount ?? '0',
      returnsGoods: header.returnsGoods ?? false,
      supplierId: supplier?.id ?? '',
      lines: lines.map((line) => ({
        productId: line.productId,
        packagingId: line.packagingId,
        ...(line.productId === null ? { description: line.name, tvaCode: line.tvaCode } : {}),
        quantity: line.quantity,
        unitPriceHt: line.unitPriceHt,
        discountRate: line.discountRate,
        sourceLineId: line.sourceLineId,
        ...lotOf(line),
      })),
    };
    return document
      ? this.#call(api.purchaseDocuments.update, {
          params: { id: document.id },
          body: { ...body, version: document.version },
        })
      : this.#call(api.purchaseDocuments.create, { body: { ...body, type } });
  }
}
export const oneMore = (quantity: string) => add(quantity, '1');
