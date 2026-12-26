import { api } from '@zaki/contracts';
import { MockProblem, route } from '@zaki/ui/testing';
import {
  add,
  compare,
  isZero,
  multiply,
  negate,
  quotient,
  round,
  subtract,
  sum,
} from '../src/decimal.js';
import { marginOf, packOf, priceFor, productOf } from './catalog.js';
import { clientOf, exposureOf } from './clients.js';
import { depositsFor, kindOf, moveCrates } from './crates.js';
import { found, matches, page, uuid, type MockArea } from './kit.js';
import {
  CASH,
  CLIENTS,
  day,
  DEPOT_A,
  DEPOT_B,
  PRODUCTS,
  sampleStamp,
  TODAY,
  TVA,
} from './world.js';

type Doc = api.SalesDocument;
type LineInput = Omit<api.SalesLineInput, 'productId'> & { productId: string | null };
type Header = Partial<
  Pick<
    Doc,
    | 'issueDate'
    | 'dueDate'
    | 'validUntil'
    | 'warehouseId'
    | 'paymentTerms'
    | 'globalDiscountRate'
    | 'customerOrderRef'
    | 'deliveryAddress'
    | 'vehiclePlate'
    | 'driverName'
    | 'driverIdNumber'
    | 'notes'
    | 'internalNotes'
  >
> & {
  globalDiscountAmount?: string | undefined;
  packagingDeposits?: Parameters<typeof depositsFor>[1];
};

const PREFIX: Record<api.SalesDocumentType, string> = {
  DEVIS: 'DV',
  BC: 'BC',
  BL: 'BL',
  FACTURE: 'FA',
  AVOIR: 'AV',
};
const last: Record<api.SalesDocumentType, number> = {
  DEVIS: 871,
  BC: 1203,
  BL: 3390,
  FACTURE: 412,
  AVOIR: 17,
};
/** Cash taken with a BL, which waits for its invoice. */
const RECEIVED: {
  readonly lines: ReadonlySet<string>;
  readonly number: string;
  readonly date: string;
  left: string;
  readonly duty: string;
}[] = [];

/** What an invoice takes of the money received with its BLs. */
function prepaymentsFor(lines: readonly api.SalesLine[], owed: string): Doc['prepayments'] {
  let left = owed;
  return RECEIVED.flatMap((received) => {
    if (!lines.some((line) => received.lines.has(line.sourceLineId ?? ''))) return [];
    const amount = compare(received.left, left) < 0 ? received.left : left;
    if (isZero(amount)) return [];
    left = subtract(left, amount);
    return [{ number: received.number, date: received.date, amount, stampDuty: received.duty }];
  });
}

const percent = (amount: string, rate: string) => round(quotient(multiply(amount, rate), '100'), 2);

const LOTS = ['C2611', 'T2609', 'J2612', 'K2610', 'G2612', 'E2612', 'H2703'];

function linesOf(inputs: readonly LineInput[], clientId: string, warehouseId: string) {
  return inputs.map((input, index): api.SalesLine => {
    if (input.productId === null) {
      const lineHt = round(multiply(input.unitPriceHt ?? '0', input.quantity), 2);
      return {
        id: uuid(),
        lineNo: index + 1,
        productId: null,
        sku: null,
        packagingId: null,
        packagingLabel: null,
        packagingLabelAr: null,
        description: input.description ?? '',
        descriptionAr: null,
        quantity: input.quantity,
        unitFactor: '1',
        baseQuantity: input.quantity,
        unitPriceHt: input.unitPriceHt ?? '0',
        discountRate: '0',
        discountAmount: '0',
        globalDiscountShare: '0',
        isFreeGoods: false,
        tvaCode: input.tvaCode ?? 'TVA19',
        tvaRate: TVA[input.tvaCode ?? 'TVA19'] ?? '19',
        lineHt,
        sourceLineId: null,
        source: null,
        remainingQuantity: input.quantity,
        warehouseId: null,
        lots: [],
        warnings: [],
        unitCost: null,
        marginRate: null,
        promotionId: null,
      };
    }
    const product = productOf(input.productId);
    const pack = packOf(product, input.packagingId);
    const resolved = priceFor(product, pack, clientId);
    const unitPriceHt = input.unitPriceHt ?? resolved;
    const discountRate = input.isFreeGoods ? '100' : (input.discountRate ?? '0');
    const gross = round(multiply(unitPriceHt, input.quantity), 2);
    const discountAmount = percent(gross, discountRate);
    const lineHt = subtract(gross, discountAmount);
    const baseQuantity = multiply(input.quantity, pack.baseQuantity);
    const depot = input.warehouseId ?? warehouseId;
    const there = product.stock.find((item) => item.warehouseId === depot)?.onHand ?? '0';
    const margin = input.isFreeGoods
      ? null
      : marginOf(
          product,
          pack,
          multiply(unitPriceHt, subtract('1', quotient(discountRate, '100'))),
        );
    const warnings: api.SalesLine['warnings'] = [];
    if (margin?.status === 'BELOW_MINIMUM') warnings.push('MARGIN_BELOW_MINIMUM');
    if (margin?.status === 'BELOW_COST') warnings.push('BELOW_COST');
    if (compare(there, baseQuantity) < 0) warnings.push('STOCK_SHORT');
    if (compare(unitPriceHt, resolved) !== 0) warnings.push('PRICE_OVERRIDDEN');
    const at_ = PRODUCTS.indexOf(product);
    return {
      id: uuid(),
      lineNo: index + 1,
      productId: product.id,
      sku: product.sku,
      packagingId: pack.id,
      packagingLabel: pack.nameFr,
      packagingLabelAr: pack.nameAr,
      description: input.description ?? product.nameFr,
      descriptionAr: product.nameAr,
      quantity: input.quantity,
      unitFactor: pack.baseQuantity,
      baseQuantity,
      unitPriceHt,
      discountRate,
      discountAmount,
      globalDiscountShare: '0',
      isFreeGoods: input.isFreeGoods ?? false,
      tvaCode: input.tvaCode ?? product.tvaCode,
      tvaRate: TVA[input.tvaCode ?? product.tvaCode] ?? '0',
      lineHt,
      sourceLineId: input.sourceLineId ?? null,
      source: null,
      remainingQuantity: baseQuantity,
      warehouseId: depot,
      lots: product.tracksLots
        ? [
            {
              lotId: product.id,
              lotNumber: LOTS[at_ % LOTS.length] ?? 'C2611',
              expiryDate: day(170 + at_ * 41),
              quantity: baseQuantity,
            },
          ]
        : [],
      warnings,
      unitCost: multiply(product.pmp, pack.baseQuantity),
      marginRate: margin?.rate ?? null,
      promotionId: input.promotionId ?? null,
    };
  });
}

function priced(doc: Doc, header: Header, inputs: readonly LineInput[]): Doc {
  const warehouseId = header.warehouseId ?? doc.warehouseId ?? DEPOT_A.id;
  const lines = linesOf(inputs, doc.clientId, warehouseId);
  const net = sum(lines.map(({ lineHt }) => lineHt));
  const rate = header.globalDiscountRate ?? '0';
  const globalDiscount = header.globalDiscountAmount ?? percent(net, rate);
  let left = globalDiscount;
  lines.forEach((line, index) => {
    const part =
      index === lines.length - 1 || isZero(net)
        ? left
        : round(quotient(multiply(line.lineHt, globalDiscount), net), 2);
    left = subtract(left, part);
    line.globalDiscountShare = part;
    line.lineHt = subtract(line.lineHt, part);
  });
  const taxes = Object.entries(Object.groupBy(lines, ({ tvaCode }) => tvaCode))
    .map(([tvaCode, group = []]) => {
      const baseHt = sum(group.map(({ lineHt }) => lineHt));
      const tvaRate = TVA[tvaCode] ?? '0';
      return {
        tvaCode,
        tvaRate,
        baseHt,
        tvaAmount: percent(baseHt, tvaRate),
        exemptionReason: null,
      };
    })
    .toSorted((a, b) => compare(b.tvaRate, a.tvaRate));
  const ht = sum(taxes.map(({ baseHt }) => baseHt));
  const tva = sum(taxes.map(({ tvaAmount }) => tvaAmount));
  const ttc = add(ht, tva);
  const packagingDeposits = depositsFor(lines, header.packagingDeposits);
  const packagingDepositTotal = sum(packagingDeposits.map(({ amount }) => amount));
  const owed = add(ttc, packagingDepositTotal);
  const client = clientOf(doc.clientId);
  const before = exposureOf(client);
  const adds = doc.type === 'FACTURE' || doc.type === 'BL';
  const exposureAfter = adds ? add(before.total, owed) : before.total;
  const cost = sum(lines.map((line) => multiply(line.unitCost ?? '0', line.quantity)));
  const { globalDiscountAmount: _amount, packagingDeposits: _crates, ...kept }: Header = header;
  return {
    ...doc,
    ...(Object.fromEntries(
      Object.entries(kept).filter(([, value]) => value !== undefined),
    ) as Partial<Doc>),
    warehouseId,
    globalDiscountRate: rate,
    lines,
    taxes,
    totals: {
      grossHt: sum(lines.map((line) => multiply(line.unitPriceHt, line.quantity))),
      lineDiscount: sum(lines.map(({ discountAmount }) => discountAmount)),
      globalDiscount,
      ht,
      tva,
      ttc,
      stampDuty: '0',
      netPayable: owed,
    },
    prepayments: doc.type === 'FACTURE' ? prepaymentsFor(lines, owed) : [],
    packagingDeposits,
    packagingDepositsTyped: header.packagingDeposits !== undefined,
    packagingDepositTotal,
    totalHt: ht,
    totalTtc: ttc,
    owedAmount: owed,
    costTotal: cost,
    marginTotal: subtract(ht, cost),
    credit: {
      before,
      exposureAfter,
      isExceeded: before.limit !== null && compare(exposureAfter, before.limit) > 0,
      policy: client.creditPolicy === 'UNLIMITED' ? 'UNLIMITED' : 'BLOCK',
      clientIsBlocked: client.isBlocked,
      hasOverdue: client.isBlocked,
    },
    blockers: [
      ...(lines.length === 0 ? (['NO_LINES'] as const) : []),
      ...(client.isBlocked && adds ? (['CLIENT_BLOCKED'] as const) : []),
      ...(client.warnings.length > 0 && doc.type === 'FACTURE'
        ? (['CLIENT_IDENTITY_INCOMPLETE'] as const)
        : []),
      ...(client.verification.nif === 'UNVERIFIED' && doc.type === 'FACTURE'
        ? (['CLIENT_UNVERIFIED'] as const)
        : []),
    ],
    version: doc.version + 1,
  };
}

function blank(type: api.SalesDocumentType, clientId: string): Doc {
  const client = clientOf(clientId);
  const id = uuid();
  const doc: Doc = {
    id,
    type,
    status: 'DRAFT',
    number: null,
    draftRef: `BR-${id.slice(-6).toUpperCase()}`,
    invoiceKind: type === 'FACTURE' ? 'STANDARD' : null,
    avoirKind: null,
    issueDate: TODAY,
    dueDate: type === 'FACTURE' ? day(client.paymentTermDays) : null,
    salesRepId: null,
    customFields: { quai: 'B2', fragile: true },
    clientId,
    clientCode: client.code,
    clientName: client.legalName,
    clientNameAr: client.legalNameAr,
    channel: 'OFFICE',
    totalHt: '0',
    totalTtc: '0',
    owedAmount: '0',
    settledAmount: '0',
    creditedAmount: '0',
    settlementStatus: 'UNPAID',
    cancellationStatus: 'NONE',
    fulfilmentStatus: type === 'BC' || type === 'BL' ? 'OPEN' : 'NOT_APPLICABLE',
    version: 1,
    validUntil: type === 'DEVIS' ? day(30) : null,
    deliveryDate: null,
    periodStart: null,
    periodEnd: null,
    avoirReason: null,
    correctsId: null,
    warehouseId: DEPOT_A.id,
    paymentTerms: client.paymentTermDays === 0 ? 'CASH' : 'ON_CREDIT',
    globalDiscountRate: '0',
    customerOrderRef: null,
    deliveryAddress: null,
    vehiclePlate: null,
    driverName: null,
    driverIdNumber: null,
    notes: null,
    internalNotes: null,
    lines: [],
    prepayments: [],
    packagingDeposits: [],
    packagingDepositsTyped: false,
    packagingDepositTotal: '0',
    taxes: [],
    totals: {
      grossHt: '0',
      lineDiscount: '0',
      globalDiscount: '0',
      ht: '0',
      tva: '0',
      ttc: '0',
      stampDuty: '0',
      netPayable: '0',
    },
    amountInWords: null,
    chain: [],
    credit: null,
    blockers: [],
    integrity: null,
    createdBy: 'Karim Benali',
    validatedBy: null,
    validatedAt: null,
  };
  return doc;
}

const step = (doc: Doc) => ({
  id: doc.id,
  type: doc.type,
  status: doc.status,
  number: doc.number,
  draftRef: doc.draftRef,
  issueDate: doc.issueDate,
  totalTtc: doc.totalTtc,
  isCurrent: false,
});

function validated(doc: Doc, date = doc.issueDate, by = 'Karim Benali'): Doc {
  last[doc.type] += 1;
  return {
    ...doc,
    status: 'VALIDATED',
    number: `${PREFIX[doc.type]}-${date.slice(0, 4)}-${String(last[doc.type]).padStart(6, '0')}`,
    draftRef: null,
    credit: null,
    blockers: [],
    validatedAt: date === TODAY ? new Date().toISOString() : `${date}T10:24:00.000Z`,
    validatedBy: by,
    integrity: {
      sequenceNo: String(last[doc.type]),
      recordHash: `9f41c7${doc.id.slice(-6)}e08ab25d6c`.padEnd(64, '3a7e10b9'),
    },
    version: doc.version + 1,
  };
}

/** A company that has been working for a few weeks. */
function seed(): Doc[] {
  const docs: Doc[] = [];
  const line = (sku: string, quantity: string, extra: Partial<LineInput> = {}): LineInput => ({
    productId: PRODUCTS.find((item) => item.sku === sku)?.id ?? null,
    quantity,
    ...extra,
  });
  const make = (
    type: api.SalesDocumentType,
    client: number,
    days: number,
    inputs: LineInput[],
    state: Partial<Doc> = {},
    done = true,
  ) => {
    const clientId = found(CLIENTS[client]).id;
    const start = { ...blank(type, clientId), issueDate: day(days) };
    if (type === 'FACTURE') start.dueDate = day(days + clientOf(clientId).paymentTermDays);
    const doc = priced(start, {}, inputs);
    const made = { ...(done ? validated(doc, day(days)) : doc), ...state };
    docs.push(made);
    return made;
  };
  const chainOf = (...items: Doc[]) => {
    for (const doc of items) {
      doc.chain = items.map((item) => ({ ...step(item), isCurrent: item === doc }));
    }
  };
  const basket = [
    line('CAF-0250', '10'),
    line('TOM-0800', '25', { discountRate: '2' }),
    line('JUS-1000', '60'),
    line('COU-1000', '30', { warehouseId: DEPOT_B.id }),
    line('SAV-0400', '12', { warehouseId: DEPOT_B.id }),
    line('LES-3000', '20'),
    line('GAU-0090', '30'),
    line('GAU-0090', '3', { isFreeGoods: true }),
    line('EAU-1500', '80'),
  ];
  make('FACTURE', 3, -104, [line('TOM-0400', '120'), line('CAF-0250', '60')], {
    settlementStatus: 'UNPAID',
  });
  make('FACTURE', 1, -46, [line('CAF-0250', '80'), line('GAU-0090', '200')], {
    settlementStatus: 'PARTIAL',
    settledAmount: '400000',
  });
  make('FACTURE', 6, -21, [line('LES-3000', '40')], {}).settlementStatus = 'PAID';
  const paid = found(docs.at(-1));
  paid.settledAmount = paid.owedAmount;
  make('BL', 1, -9, [line('JUS-1000', '120'), line('EAU-1500', '200')]);
  const onTheRoad = make('BL', 1, -6, [line('TOM-0800', '40'), line('HUI-5000', '12')]);
  const duty = sampleStamp(onTheRoad.owedAmount);
  RECEIVED.push({
    lines: new Set(onTheRoad.lines.map(({ id }) => id)),
    number: `RC-V03-${onTheRoad.issueDate.slice(0, 4)}-000017`,
    date: onTheRoad.issueDate,
    left: onTheRoad.owedAmount,
    duty,
  });
  make('BL', 4, -5, [line('COU-1000', '60')]);
  make('BC', 1, -2, [line('CAF-0250', '100'), line('GAU-0090', '50')]);
  make('DEVIS', 5, -2, [line('CAF-0250', '6'), line('SAV-0400', '4')]);
  const credited = make('FACTURE', 2, -4, [line('TOP-0500', '20'), line('COU-1000', '18')]);
  const avoir = make('AVOIR', 2, -1, [line('TOP-0500', '3')], {
    avoirKind: 'PARTIAL',
    avoirReason: 'RETURN',
    correctsId: credited.id,
  });
  credited.creditedAmount = avoir.owedAmount;
  credited.settledAmount = avoir.owedAmount;
  credited.settlementStatus = 'PARTIAL';
  credited.cancellationStatus = 'PARTIALLY_CREDITED';
  chainOf(credited, avoir);

  const devis = make('DEVIS', 0, -3, basket);
  const bc = make('BC', 0, -3, basket, { fulfilmentStatus: 'COMPLETE' });
  const bl = make('BL', 0, -1, basket, { fulfilmentStatus: 'COMPLETE' });
  const facture = make(
    'FACTURE',
    0,
    0,
    basket.map((input, index) => ({ ...input, sourceLineId: found(bl.lines[index]).id })),
    {},
    false,
  );
  chainOf(devis, bc, bl, facture);
  make('DEVIS', 4, 0, [line('HUI-5000', '20'), line('SEM-0025', '40')], {}, false);
  return docs;
}

/** What `sales` shares with the other areas of the sample company. */
export const DOCUMENTS: Doc[] = seed();
/** A BC that a client sent through the order portal: products by their place in the list. */
export function portalDraft(clientId: string, lines: readonly [index: number, quantity: string][]) {
  const inputs = lines.map(([index, quantity]) => ({
    productId: found(PRODUCTS[index]).id,
    quantity,
  }));
  const doc = priced({ ...blank('BC', clientId), channel: 'PORTAL' }, {}, inputs);
  DOCUMENTS.push(doc);
  return doc;
}
export const documentOf = (id: string) => found(DOCUMENTS.find((item) => item.id === id));

const replace = (doc: Doc): Doc => {
  const index = DOCUMENTS.findIndex((item) => item.id === doc.id);
  if (index < 0) DOCUMENTS.push(doc);
  else DOCUMENTS[index] = doc;
  for (const other of DOCUMENTS) {
    other.chain = other.chain.map((item) =>
      item.id === doc.id ? { ...step(doc), isCurrent: item.isCurrent } : item,
    );
  }
  return doc;
};

const headerOf = (
  body: Omit<Header, 'dueDate'> & { dueDate?: string | null | undefined },
): Header => {
  const { ...rest } = body as Header & { lines?: unknown; version?: unknown; clientId?: unknown };
  delete rest.lines;
  delete rest.version;
  delete rest.clientId;
  return rest;
};

/** The next paper of the chain, with what is left. */
function follow(
  source: Doc,
  type: api.SalesDocumentType,
  extra: Partial<Doc> = {},
  crates: Header['packagingDeposits'] = source.packagingDepositsTyped && type !== 'AVOIR'
    ? source.packagingDeposits
    : undefined,
): Doc {
  const next = priced(
    { ...blank(type, source.clientId), ...extra },
    { warehouseId: source.warehouseId ?? DEPOT_A.id, packagingDeposits: crates },
    source.lines.map((line) => ({
      productId: line.productId,
      packagingId: line.packagingId ?? undefined,
      quantity: line.quantity,
      description: line.description,
      unitPriceHt: line.unitPriceHt,
      discountRate: line.discountRate,
      isFreeGoods: line.isFreeGoods,
      warehouseId: line.warehouseId ?? undefined,
      sourceLineId: line.id,
    })),
  );
  for (const line of next.lines) {
    const from = DOCUMENTS.find((doc) => doc.lines.some(({ id }) => id === line.sourceLineId));
    if (from) line.source = { type: from.type, number: from.number, issueDate: from.issueDate };
  }
  const before = source.chain.length > 0 ? source.chain : [{ ...step(source) }];
  const chain = [...before, step(next)];
  for (const doc of [...DOCUMENTS, next]) {
    if (chain.some((item) => item.id === doc.id)) {
      doc.chain = chain.map((item) => ({ ...item, isCurrent: item.id === doc.id }));
    }
  }
  return replace(next);
}

export const sales: MockArea = () => [
  route(api.salesDocuments.list, ({ query }) =>
    page(
      DOCUMENTS.filter(
        (doc) =>
          doc.status !== 'DISCARDED' &&
          (!query.type || doc.type === query.type) &&
          (!query.status || doc.status === query.status) &&
          (!query.clientId || doc.clientId === query.clientId) &&
          (!query.settlement ||
            (doc.status === 'VALIDATED' && doc.settlementStatus === query.settlement)) &&
          (!query.fulfilment || doc.fulfilmentStatus === query.fulfilment) &&
          (!query.from || doc.issueDate >= query.from) &&
          (!query.to || doc.issueDate <= query.to) &&
          (!query.overdue ||
            (doc.status === 'VALIDATED' &&
              doc.settlementStatus !== 'PAID' &&
              doc.dueDate !== null &&
              doc.dueDate < TODAY)) &&
          matches(
            query.q,
            doc.number,
            doc.draftRef,
            doc.clientName,
            doc.clientNameAr,
            doc.clientCode,
          ),
      ).toSorted((a, b) => b.issueDate.localeCompare(a.issueDate) || b.id.localeCompare(a.id)),
    ),
  ),
  // Before `:id`, which would match the word too.
  route(api.salesDocuments.recapCandidates, ({ query }) => {
    const groups = Object.entries(
      Object.groupBy(
        DOCUMENTS.filter(
          (doc) =>
            doc.type === 'BL' &&
            doc.status === 'VALIDATED' &&
            doc.fulfilmentStatus === 'OPEN' &&
            doc.issueDate.startsWith(query.month) &&
            (!query.clientId || doc.clientId === query.clientId),
        ),
        (doc) => doc.clientId,
      ),
    );
    return {
      items: groups.map(([clientId, group = []]) => {
        const client = clientOf(clientId);
        return {
          clientId,
          clientName: client.legalName,
          clientNameAr: client.legalNameAr,
          isRegular: client.isRegular,
          totalTtc: sum(group.map(({ totalTtc }) => totalTtc)),
          deliveries: group.map((doc) => ({
            id: doc.id,
            number: doc.number ?? '',
            issueDate: doc.issueDate,
            totalTtc: doc.totalTtc,
          })),
        };
      }),
    };
  }),
  route(api.salesDocuments.recap, ({ body }) => {
    if (body.month >= TODAY.slice(0, 7)) throw new MockProblem('sales.recap_month_open');
    const sources = DOCUMENTS.filter(
      (doc) =>
        doc.type === 'BL' &&
        doc.clientId === body.clientId &&
        doc.fulfilmentStatus === 'OPEN' &&
        doc.issueDate.startsWith(body.month),
    );
    const [first] = sources;
    if (!first) throw new MockProblem('sales.recap_nothing_to_invoice');
    return follow({ ...first, lines: sources.flatMap(({ lines }) => lines) }, 'FACTURE', {
      invoiceKind: 'RECAPITULATIVE',
      periodStart: `${body.month}-01`,
    });
  }),
  route(api.salesDocuments.get, ({ params }) => documentOf(params.id)),
  route(api.salesDocuments.create, ({ body }) => {
    const doc = priced(
      blank(body.type, body.clientId),
      headerOf(body as Header),
      body.lines as LineInput[],
    );
    doc.chain = [{ ...step(doc), isCurrent: true }];
    return replace(doc);
  }),
  route(api.salesDocuments.save, ({ params, body }) => {
    const doc = documentOf(params.id);
    if (doc.status !== 'DRAFT') throw new MockProblem('resource.invalid_state');
    if (doc.version !== body.version) throw new MockProblem('resource.version_conflict');
    const client = clientOf(body.clientId);
    return replace(
      priced(
        {
          ...doc,
          clientId: client.id,
          clientCode: client.code,
          clientName: client.legalName,
          clientNameAr: client.legalNameAr,
        },
        headerOf(body as Header),
        body.lines as LineInput[],
      ),
    );
  }),
  route(api.salesDocuments.discard, ({ params }) => {
    documentOf(params.id).status = 'DISCARDED';
    return null;
  }),
  route(api.salesDocuments.validate, ({ params, body, approval }) => {
    const doc = documentOf(params.id);
    if (doc.version !== body.version) throw new MockProblem('resource.version_conflict');
    const [blocker] = doc.blockers;
    if (blocker) {
      throw new MockProblem(
        (
          {
            NO_LINES: 'sales.document_empty',
            CLIENT_BLOCKED: 'sales.client_blocked',
            CLIENT_IDENTITY_INCOMPLETE: 'sales.client_identity_incomplete',
            CLIENT_UNVERIFIED: 'sales.client_unverified',
            RULESET_MISSING: 'fiscal.ruleset_missing',
            BL_AUTHORIZATION_MISSING: 'sales.bl_authorization_missing',
          } as const
        )[blocker],
        blocker === 'CLIENT_BLOCKED' ? { approvable: 'sales.credit_limit.override' } : {},
      );
    }
    if (compare(doc.totalTtc, body.expectedTotalTtc) !== 0) {
      throw new MockProblem('sales.total_changed', {
        params: { expected: body.expectedTotalTtc, actual: doc.totalTtc },
      });
    }
    if (doc.type !== 'AVOIR' && doc.credit?.isExceeded && !body.payment && !approval) {
      throw new MockProblem('sales.credit_limit_exceeded', {
        params: { limit: doc.credit.before.limit, exposureAfter: doc.credit.exposureAfter },
        approvable: 'sales.credit_limit.override',
      });
    }
    const part = body.payment?.parts[0];
    const before = sum(doc.prepayments.map(({ amount }) => amount));
    const due = subtract(doc.owedAmount, before);
    const taken = part ? (part.amount ?? due) : '0';
    if (compare(taken, due) > 0) {
      throw new MockProblem('request.invalid', {
        fields: [{ path: 'payment.parts.0.amount', code: 'exceeds_total' }],
      });
    }
    for (const { number, amount } of doc.prepayments) {
      const received = found(RECEIVED.find((item) => item.number === number));
      received.left = subtract(received.left, amount);
    }
    const paid = add(before, taken);
    const stampDuty = part?.mode === 'CASH' ? sampleStamp(taken) : '0';
    const done = validated(doc);
    done.settledAmount = paid;
    done.settlementStatus = isZero(paid)
      ? 'UNPAID'
      : compare(paid, doc.owedAmount) >= 0
        ? 'PAID'
        : 'PARTIAL';
    done.totals = {
      ...done.totals,
      stampDuty,
      netPayable: add(done.owedAmount, stampDuty),
    };
    const client = clientOf(doc.clientId);
    if (doc.type === 'FACTURE')
      client.balance = add(client.balance, subtract(doc.owedAmount, paid));
    if (doc.type === 'BL') client.uninvoiced = add(client.uninvoiced, doc.owedAmount);
    if (doc.type === 'AVOIR') {
      client.balance = add(client.balance, negate(doc.owedAmount));
      const origin = DOCUMENTS.find((item) => item.id === doc.correctsId);
      if (origin) {
        origin.creditedAmount = add(origin.creditedAmount, doc.owedAmount);
        const settled = add(origin.settledAmount, doc.owedAmount);
        const full = compare(settled, origin.owedAmount) >= 0;
        origin.settledAmount = full ? origin.owedAmount : settled;
        origin.settlementStatus = full ? 'PAID' : 'PARTIAL';
        origin.cancellationStatus =
          compare(origin.creditedAmount, origin.owedAmount) >= 0
            ? 'CANCELLED'
            : 'PARTIALLY_CREDITED';
      }
    }
    const delivered = doc.type === 'FACTURE' && doc.chain.some(({ type }) => type === 'BL');
    if (doc.type === 'AVOIR' || doc.type === 'BL' || (doc.type === 'FACTURE' && !delivered)) {
      const back = doc.type === 'AVOIR';
      for (const { returnableId, quantity, unitDeposit } of doc.packagingDeposits ?? []) {
        moveCrates(
          client,
          kindOf(returnableId),
          back ? 'RETURNED_BY_PARTNER' : 'OUT_TO_PARTNER',
          back ? negate(quantity) : quantity,
          { unitDeposit, reference: done.number, salesDocumentId: doc.id },
        );
      }
    }
    // The papers before this one in the chain have now been delivered or invoiced.
    for (const { id } of doc.chain) {
      const other = DOCUMENTS.find((item) => item.id === id);
      const closes =
        (other?.type === 'BC' && (doc.type === 'BL' || doc.type === 'FACTURE')) ||
        (other?.type === 'BL' && doc.type === 'FACTURE');
      if (other && closes) other.fulfilmentStatus = 'COMPLETE';
    }
    if (doc.type === 'BL' || doc.type === 'FACTURE') {
      for (const line of doc.lines) {
        const there = PRODUCTS.find((item) => item.id === line.productId)?.stock.find(
          (item) => item.warehouseId === line.warehouseId,
        );
        if (there && !doc.chain.some(({ type }) => type === 'BL' && doc.type === 'FACTURE')) {
          there.onHand = subtract(there.onHand, line.baseQuantity);
        }
      }
    }
    if (part?.mode === 'CASH') CASH.balance = add(CASH.balance, add(taken, stampDuty));
    return {
      document: replace(done),
      receipts: part
        ? [
            {
              paymentId: uuid(),
              number: `RC-${TODAY.slice(0, 4)}-${String(218 + last.FACTURE).padStart(6, '0')}`,
              mode: part.mode,
              amount: taken,
              stampDuty,
              cashDue: add(paid, stampDuty),
              change: '0',
            },
          ]
        : [],
    };
  }),
  route(api.salesDocuments.convert, ({ params, body }) => follow(documentOf(params.id), body.to)),
  route(api.salesDocuments.close, ({ params }) => {
    const doc = documentOf(params.id);
    doc.fulfilmentStatus = 'CLOSED';
    return doc;
  }),
  route(api.salesDocuments.creditNote, ({ params, body }) => {
    const source = documentOf(params.id);
    if (source.cancellationStatus === 'CANCELLED') throw new MockProblem('resource.invalid_state');
    const { lines } = body;
    const credited: Doc = lines
      ? {
          ...source,
          lines: lines.map((wish) => {
            const line = found(source.lines.find(({ id }) => id === wish.lineId));
            return 'amountHt' in wish
              ? { ...line, packagingId: null, quantity: '1', unitPriceHt: wish.amountHt }
              : { ...line, quantity: wish.quantity };
          }),
        }
      : source;
    return follow(
      credited,
      'AVOIR',
      {
        avoirKind: lines ? 'PARTIAL' : 'FULL',
        avoirReason: body.reason,
        correctsId: source.id,
        notes: body.note ?? null,
      },
      body.packagingDeposits ?? (body.returnsGoods ? undefined : []),
    );
  }),
];
export const soldOn = (date: string): Doc[] =>
  DOCUMENTS.filter((doc) => doc.status === 'VALIDATED' && doc.issueDate === date);
