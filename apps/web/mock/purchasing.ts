import { api, type BodyOf } from '@zaki/contracts';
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
import { packOf, productOf } from './catalog.js';
import { depositsFor, kindOf, moveCrates } from './crates.js';
import { found, matches, page, uuid, type MockArea } from './kit.js';
import { moveLot } from './lots.js';
import { move } from './stock.js';
import { at, day, DEPOT_A, PRODUCTS, TODAY, TVA } from './world.js';

type Doc = api.PurchaseDocument;
type Body = Omit<BodyOf<typeof api.purchaseDocuments.update>, 'version'>;
type LineInput = Omit<Body['lines'][number], 'discountRate'> & { discountRate: string };
type Input = Omit<Body, 'lines' | 'discountAmount' | 'returnsGoods'> & {
  lines: LineInput[];
  discountAmount: string;
  returnsGoods: boolean;
};
/** With what the server fills in when it is left out. */
const inputOf = (body: Body): Input => ({
  ...body,
  discountAmount: body.discountAmount ?? '0',
  returnsGoods: body.returnsGoods ?? false,
  lines: body.lines.map((line) => ({ ...line, discountRate: line.discountRate ?? '0' })),
});

const supplier = (
  code: string,
  legalName: string,
  legalNameAr: string,
  extra: Partial<api.Supplier> = {},
): api.Supplier => ({
  id: uuid(),
  code,
  kind: 'COMPANY',
  legalName,
  legalNameAr,
  tradeName: null,
  legalForm: 'SARL',
  rc: '16/00-0987654B12',
  nif: '001216098765432',
  nis: null,
  ai: null,
  address: 'Zone industrielle, lot 14',
  wilayaCode: '16',
  phone: '021 00 00 00',
  email: null,
  notes: null,
  isAlsoClient: false,
  isArchived: false,
  currencyCode: 'DZD',
  paymentTermDays: 30,
  leadTimeDays: 5,
  isBlocked: false,
  balance: '0',
  missingForTva: [],
  version: 1,
  ...extra,
});
/** Every name and number is invented. */
export const SUPPLIERS: api.Supplier[] = [
  supplier('F001', 'SPA Conserverie du Tell', 'ش.ذ.أ مصبرات التل', { wilayaCode: '09' }),
  supplier('F002', 'SARL Boissons Ighil', 'ش.ذ.م.م مشروبات إيغيل', {
    wilayaCode: '06',
    paymentTermDays: 15,
  }),
  supplier('F003', 'EURL Torréfaction Kaci', 'م.ذ.ش.و محمصة قاسي', {
    nif: null,
    missingForTva: ['nif'],
    paymentTermDays: 0,
  }),
  supplier('F004', 'SARL Hygiène Atlas', 'ش.ذ.م.م نظافة الأطلس', { isBlocked: true }),
];
export const supplierOf = (id: string) => found(SUPPLIERS.find((item) => item.id === id));

const PREFIX: Record<api.PurchaseDocumentType, string> = {
  BON_COMMANDE: 'CF',
  BON_RECEPTION: 'BR',
  FACTURE_FOURNISSEUR: 'FF',
  AVOIR_FOURNISSEUR: 'AF',
};
const last: Record<api.PurchaseDocumentType, number> = {
  BON_COMMANDE: 140,
  BON_RECEPTION: 209,
  FACTURE_FOURNISSEUR: 186,
  AVOIR_FOURNISSEUR: 7,
};
const percent = (amount: string, rate: string) => round(quotient(multiply(amount, rate), '100'), 2);
const cartonCost = (product: (typeof PRODUCTS)[number]) =>
  round(multiply(product.pmp, packOf(product).baseQuantity), 2);

function priced(doc: Doc, input: Input): Doc {
  const lines = input.lines.map((line, index): api.PurchaseLine => {
    const product = line.productId ? productOf(line.productId) : null;
    const pack = product && packOf(product, line.packagingId ?? undefined);
    const tvaCode = line.tvaCode ?? product?.tvaCode ?? 'TVA19';
    const gross = round(multiply(line.unitPriceHt, line.quantity), 2);
    const quantity = multiply(line.quantity, pack?.baseQuantity ?? '1');
    return {
      id: uuid(),
      lineNo: index + 1,
      productId: product?.id ?? null,
      sku: product?.sku ?? null,
      packagingId: pack?.id ?? null,
      packagingNameFr: pack?.nameFr ?? null,
      packagingNameAr: pack?.nameAr ?? null,
      description: line.description ?? product?.nameFr ?? '',
      descriptionAr: product?.nameAr ?? null,
      packagingQuantity: line.quantity,
      quantity,
      unitPriceHt: line.unitPriceHt,
      discountRate: line.discountRate,
      lineHt: subtract(gross, percent(gross, line.discountRate)),
      tvaCode,
      tvaRate: TVA[tvaCode] ?? '0',
      sourceLineId: line.sourceLineId ?? null,
      remainingQuantity: quantity,
      tracksLots: product?.tracksLots ?? false,
      lotNumber: line.lotNumber?.toUpperCase() ?? null,
      productionDate: line.productionDate ?? null,
      expiryDate: line.expiryDate ?? null,
    };
  });
  const net = sum(lines.map(({ lineHt }) => lineHt));
  let left = input.discountAmount;
  lines.forEach((line, index) => {
    const part =
      index === lines.length - 1 || isZero(net)
        ? left
        : round(quotient(multiply(line.lineHt, input.discountAmount), net), 2);
    left = subtract(left, part);
    line.lineHt = subtract(line.lineHt, part);
  });
  const partner = supplierOf(input.supplierId);
  const taxes = Object.entries(Object.groupBy(lines, ({ tvaCode }) => tvaCode)).map(
    ([tvaCode, group = []]) => {
      const baseHt = sum(group.map(({ lineHt }) => lineHt));
      const computed = percent(baseHt, TVA[tvaCode] ?? '0');
      const printed = input.supplierTva?.find((item) => item.tvaCode === tvaCode)?.tvaAmount;
      const gap = printed === undefined ? '0' : subtract(printed, computed);
      if (compare(gap, '1') > 0 || compare(gap, '-1') < 0) {
        throw new MockProblem('purchasing.supplier_tva_mismatch', {
          params: { tvaCode, expected: computed },
        });
      }
      const isDeductible = partner.missingForTva.length === 0;
      return {
        tvaCode,
        tvaRate: TVA[tvaCode] ?? '0',
        baseHt,
        tvaAmount: printed ?? computed,
        isDeductible,
        nonDeductibleReason: isDeductible ? null : 'MISSING_IDENTITY',
      };
    },
  );
  const totalHt = sum(taxes.map(({ baseHt }) => baseHt));
  const totalTva = sum(taxes.map(({ tvaAmount }) => tvaAmount));
  const invoice = doc.type === 'FACTURE_FOURNISSEUR';
  const receives = invoice || doc.type === 'BON_RECEPTION';
  const packagingDeposits = depositsFor(input.lines, input.packagingDeposits);
  const packagingDepositTotal = sum(packagingDeposits.map(({ amount }) => amount));
  return {
    ...doc,
    supplierId: partner.id,
    supplierName: partner.legalName,
    supplierNameAr: partner.legalNameAr,
    warehouseId: input.warehouseId ?? DEPOT_A.id,
    supplierNumber: input.supplierNumber ?? null,
    supplierDate: input.supplierDate ?? null,
    dueDate: input.dueDate ?? (invoice ? day(partner.paymentTermDays) : null),
    expectedOn: input.expectedOn ?? null,
    paymentMode: input.paymentMode ?? null,
    discountAmount: input.discountAmount,
    notes: input.notes ?? null,
    correctsId: input.correctsId ?? null,
    returnsGoods: input.returnsGoods,
    lines,
    taxes,
    totalHt,
    totalTva,
    totalTtc: add(totalHt, totalTva),
    packagingDeposits,
    packagingDepositsTyped: input.packagingDeposits !== undefined,
    packagingDepositTotal,
    netPayable: sum([totalHt, totalTva, packagingDepositTotal]),
    warnings: [
      ...(invoice && partner.missingForTva.length > 0
        ? [{ code: 'supplier_identity_incomplete', params: { missing: 'nif' } }]
        : []),
      ...lines.flatMap((line) => {
        const product = line.productId ? productOf(line.productId) : null;
        const lineNo = String(line.lineNo);
        const ends = line.expiryDate ?? null;
        const usual =
          product && multiply(product.pmp, packOf(product, line.packagingId ?? '').baseQuantity);
        return [
          ...(receives && product?.tracksLots && !line.lotNumber
            ? [{ code: 'lot_missing', params: { lineNo } }]
            : []),
          ...(receives && ends !== null && ends <= day(90)
            ? [{ code: 'lot_expires_soon', params: { lineNo, expiryDate: ends } }]
            : []),
          ...(usual && doc.type !== 'AVOIR_FOURNISSEUR' && compare(line.unitPriceHt, usual) > 0
            ? [{ code: 'price_changed', params: { lineNo, lastPriceHt: round(usual, 2) } }]
            : []),
        ];
      }),
    ],
    version: doc.version + 1,
  };
}

const blank = (type: api.PurchaseDocumentType): Doc => ({
  id: uuid(),
  type,
  status: 'DRAFT',
  number: null,
  supplierNumber: null,
  supplierDate: null,
  issueDate: TODAY,
  dueDate: null,
  expectedOn: null,
  supplierId: '',
  supplierName: '',
  supplierNameAr: null,
  warehouseId: null,
  currencyCode: 'DZD',
  totalHt: '0',
  totalTva: '0',
  totalTtc: '0',
  netPayable: '0',
  packagingDeposits: [],
  packagingDepositsTyped: false,
  packagingDepositTotal: '0',
  settledAmount: '0',
  settlementStatus: 'UNPAID',
  fulfilmentStatus: type === 'BON_COMMANDE' || type === 'BON_RECEPTION' ? 'OPEN' : 'NOT_APPLICABLE',
  cancellationStatus: 'NONE',
  version: 0,
  exchangeRate: '1',
  paymentMode: null,
  discountAmount: '0',
  correctsId: null,
  returnsGoods: false,
  notes: null,
  lines: [],
  taxes: [],
  links: [],
  warnings: [],
  validatedAt: null,
  validatedBy: null,
});
const validated = (doc: Doc, days = 0): Doc => {
  last[doc.type] += 1;
  return {
    ...doc,
    status: 'VALIDATED',
    number: `${PREFIX[doc.type]}-${TODAY.slice(0, 4)}-${String(last[doc.type]).padStart(6, '0')}`,
    issueDate: day(days),
    warnings: [],
    validatedAt: days === 0 ? new Date().toISOString() : at(days),
    validatedBy: 'Karim Benali',
    version: doc.version + 1,
  };
};
const link = (source: Doc, target: Doc) => {
  source.links.push({
    id: target.id,
    type: target.type,
    number: target.number,
    direction: 'TARGET',
  });
  target.links.push({
    id: source.id,
    type: source.type,
    number: source.number,
    direction: 'SOURCE',
  });
};

export const PURCHASES: Doc[] = [];
function seed() {
  const lines = (...picks: [string, string][]): LineInput[] =>
    picks.map(([sku, quantity]) => {
      const product = found(PRODUCTS.find((item) => item.sku === sku));
      return {
        productId: product.id,
        packagingId: packOf(product).id,
        quantity,
        unitPriceHt: cartonCost(product),
        discountRate: '0',
      };
    });
  const make = (
    type: api.PurchaseDocumentType,
    who: number,
    days: number,
    items: LineInput[],
    extra: Partial<Doc> = {},
    draft = false,
  ) => {
    const input: Input = {
      supplierId: found(SUPPLIERS[who]).id,
      lines: items,
      discountAmount: '0',
      returnsGoods: false,
    };
    const doc = priced(blank(type), input);
    const made = { ...(draft ? doc : validated(doc, days)), ...extra };
    PURCHASES.push(made);
    return made;
  };
  const goods = lines(['TOM-0400', '400'], ['TOM-0800', '160'], ['TOP-0500', '120']);
  const order = make('BON_COMMANDE', 0, -9, goods, { fulfilmentStatus: 'COMPLETE' });
  const receipt = make('BON_RECEPTION', 0, -4, goods, {
    supplierNumber: 'BL 2214',
    supplierDate: day(-4),
  });
  link(order, receipt);
  make('BON_RECEPTION', 0, -2, lines(['TOM-0400', '80']), {
    supplierNumber: 'BL 2231',
    supplierDate: day(-2),
  });
  make('BON_COMMANDE', 1, -1, lines(['JUS-1000', '600'], ['EAU-1500', '900']), {
    expectedOn: day(3),
  });
  const old = make('FACTURE_FOURNISSEUR', 1, -34, lines(['JUS-1000', '900']), {
    supplierNumber: 'F-26/0871',
    supplierDate: day(-35),
    dueDate: day(-19),
    settlementStatus: 'PARTIAL',
    settledAmount: '250000',
  });
  const recent = make('FACTURE_FOURNISSEUR', 0, -12, lines(['TOP-0500', '300']), {
    supplierNumber: '1187/2026',
    supplierDate: day(-13),
    dueDate: day(18),
  });
  make(
    'FACTURE_FOURNISSEUR',
    2,
    0,
    lines(['CAF-0250', '60']).map((item) => ({
      ...item,
      unitPriceHt: add(item.unitPriceHt, '96'),
    })),
    { supplierNumber: '0452', supplierDate: TODAY, warehouseId: DEPOT_A.id },
    true,
  );
  for (const doc of [old, recent]) {
    const partner = supplierOf(doc.supplierId);
    partner.balance = add(partner.balance, subtract(doc.netPayable, doc.settledAmount));
  }
}
seed();
const documentOf = (id: string) => found(PURCHASES.find((item) => item.id === id));
const keep = (doc: Doc) => {
  const at_ = PURCHASES.findIndex((item) => item.id === doc.id);
  if (at_ < 0) PURCHASES.push(doc);
  else PURCHASES[at_] = doc;
  return doc;
};

export const purchasing: MockArea = () => [
  route(api.suppliers.list, ({ query }) =>
    page(
      SUPPLIERS.filter(
        (item) =>
          item.isArchived === (query.archived === 'true') &&
          matches(query.q, item.legalName, item.legalNameAr, item.code, item.nif, item.phone),
      ),
    ),
  ),
  route(api.suppliers.create, ({ body }) => {
    const created = supplier(
      body.code ?? `F${String(SUPPLIERS.length + 1).padStart(3, '0')}`,
      body.legalName,
      body.legalNameAr ?? '',
      {
        ...(Object.fromEntries(
          Object.entries(body).filter(([, value]) => value !== undefined),
        ) as Partial<api.Supplier>),
        nif: body.nif ?? null,
        address: body.address ?? null,
        rc: body.rc ?? null,
      },
    );
    created.missingForTva = (['nif', 'address'] as const).filter((key) => !created[key]);
    SUPPLIERS.push(created);
    return created;
  }),
  route(api.suppliers.get, ({ params }) => ({ ...supplierOf(params.id) })),
  route(api.suppliers.update, ({ params, body }) => {
    const item = supplierOf(params.id);
    if (item.version !== body.version) throw new MockProblem('resource.version_conflict');
    Object.assign(item, body, { version: item.version + 1 });
    item.missingForTva = (['nif', 'address'] as const).filter((key) => !item[key]);
    return { ...item };
  }),
  route(api.suppliers.products, () =>
    page(
      PRODUCTS.map((product) => ({
        id: product.id,
        productId: product.id,
        sku: product.sku,
        nameFr: product.nameFr,
        nameAr: product.nameAr,
        packagingId: packOf(product).id,
        supplierSku: null,
        lastPriceHt: cartonCost(product),
        lastPurchasedOn: day(-12),
      })),
    ),
  ),
  route(api.suppliers.statement, ({ params, query }) => {
    let balance = '0';
    const items = PURCHASES.filter(
      (doc) =>
        doc.supplierId === params.id &&
        doc.status === 'VALIDATED' &&
        (doc.type === 'FACTURE_FOURNISSEUR' || doc.type === 'AVOIR_FOURNISSEUR'),
    )
      .toSorted((a, b) => a.issueDate.localeCompare(b.issueDate))
      .flatMap((doc) => {
        const credit = doc.type === 'AVOIR_FOURNISSEUR';
        const amount = credit ? negate(doc.netPayable) : doc.netPayable;
        const entry = {
          id: uuid(),
          entryDate: doc.issueDate,
          dueDate: doc.dueDate,
          kind: credit ? 'AVOIR' : 'FACTURE',
          reference: doc.number,
          amount,
          balance: (balance = add(balance, amount)),
          purchaseDocumentId: doc.id,
          paymentId: null,
        };
        if (isZero(doc.settledAmount)) return [entry];
        const paid = negate(doc.settledAmount);
        return [
          entry,
          {
            ...entry,
            id: uuid(),
            dueDate: null,
            kind: 'PAYMENT',
            reference: `DC-${TODAY.slice(0, 4)}-000093`,
            amount: paid,
            balance: (balance = add(balance, paid)),
            purchaseDocumentId: null,
            paymentId: uuid(),
          },
        ];
      })
      .filter((item) => item.entryDate >= query.from && item.entryDate <= query.to);
    return { openingBalance: '0', closingBalance: balance, items };
  }),

  route(api.purchaseDocuments.list, ({ query }) =>
    page(
      PURCHASES.filter(
        (doc) =>
          doc.status !== 'DISCARDED' &&
          (!query.type || doc.type === query.type) &&
          (!query.status || doc.status === query.status) &&
          (!query.supplierId || doc.supplierId === query.supplierId) &&
          (query.open !== 'true' ||
            (doc.status === 'VALIDATED' &&
              (doc.type === 'FACTURE_FOURNISSEUR'
                ? doc.settlementStatus !== 'PAID'
                : doc.fulfilmentStatus === 'OPEN' || doc.fulfilmentStatus === 'PARTIAL'))) &&
          (!query.from || doc.issueDate >= query.from) &&
          (!query.to || doc.issueDate <= query.to) &&
          matches(query.q, doc.number, doc.supplierName, doc.supplierNumber),
      ).toSorted((a, b) => b.issueDate.localeCompare(a.issueDate)),
    ),
  ),
  route(api.purchaseDocuments.create, ({ body }) => keep(priced(blank(body.type), inputOf(body)))),
  route(api.purchaseDocuments.convert, ({ body }) => {
    const sources = body.sourceIds.map(documentOf);
    const [first] = sources;
    const next = priced(blank(body.to), {
      supplierId: found(first).supplierId,
      warehouseId: found(first).warehouseId,
      discountAmount: '0',
      returnsGoods: body.to === 'AVOIR_FOURNISSEUR',
      correctsId: body.to === 'AVOIR_FOURNISSEUR' ? found(first).id : null,
      lines: sources.flatMap((source) =>
        source.lines.map((line) => ({
          productId: line.productId,
          packagingId: line.packagingId,
          description: line.description,
          quantity: line.packagingQuantity,
          unitPriceHt: line.unitPriceHt,
          discountRate: line.discountRate,
          tvaCode: line.tvaCode,
          sourceLineId: line.id,
          lotNumber: line.lotNumber,
          productionDate: line.productionDate,
          expiryDate: line.expiryDate,
        })),
      ),
    });
    for (const source of sources) link(source, next);
    return keep(next);
  }),
  route(api.purchaseDocuments.get, ({ params }) => documentOf(params.id)),
  route(api.purchaseDocuments.update, ({ params, body }) => {
    const doc = documentOf(params.id);
    if (doc.version !== body.version) throw new MockProblem('resource.version_conflict');
    return keep(priced(doc, inputOf(body)));
  }),
  route(api.purchaseDocuments.discard, ({ params }) =>
    keep({ ...documentOf(params.id), status: 'DISCARDED' }),
  ),
  route(api.purchaseDocuments.validate, ({ params, body }) => {
    const doc = documentOf(params.id);
    if (doc.version !== body.version) throw new MockProblem('resource.version_conflict');
    const partner = supplierOf(doc.supplierId);
    if (partner.isBlocked) throw new MockProblem('purchasing.supplier_blocked');
    if (doc.type.endsWith('FOURNISSEUR') && (!doc.supplierNumber || !doc.supplierDate)) {
      throw new MockProblem('purchasing.supplier_reference_missing');
    }
    const done = validated(doc);
    const received = doc.links.some(
      (item) => item.direction === 'SOURCE' && item.type === 'BON_RECEPTION',
    );
    const enters =
      doc.type === 'BON_RECEPTION' || (doc.type === 'FACTURE_FOURNISSEUR' && !received);
    const leaves = doc.type === 'AVOIR_FOURNISSEUR' && doc.returnsGoods;
    if (enters || leaves) {
      const bare = doc.lines.find(
        (line) => line.productId && productOf(line.productId).tracksLots && !line.lotNumber,
      );
      if (enters && bare) {
        throw new MockProblem('inventory.lot_required', { params: { sku: bare.sku ?? '' } });
      }
      for (const item of doc.packagingDeposits ?? []) {
        moveCrates(
          partner,
          kindOf(item.returnableId),
          leaves ? 'RETURNED_TO_PARTNER' : 'IN_FROM_PARTNER',
          leaves ? item.quantity : negate(item.quantity),
          {
            unitDeposit: item.unitDeposit,
            reference: done.number,
            purchaseDocumentId: doc.id,
          },
        );
      }
    }
    for (const line of doc.lines) {
      if (!line.productId || !(enters || leaves)) continue;
      move(
        productOf(line.productId),
        doc.warehouseId ?? DEPOT_A.id,
        leaves ? negate(line.quantity) : line.quantity,
        leaves ? 'PURCHASE_RETURN' : 'PURCHASE_RECEIPT',
        done.number ?? '',
      );
      moveLot(productOf(line.productId), line, {
        warehouseId: doc.warehouseId ?? DEPOT_A.id,
        supplierName: partner.legalName,
        quantity: leaves ? negate(line.quantity) : line.quantity,
        number: done.number ?? '',
      });
    }
    if (doc.type === 'FACTURE_FOURNISSEUR') partner.balance = add(partner.balance, doc.netPayable);
    if (doc.type === 'AVOIR_FOURNISSEUR') {
      partner.balance = subtract(partner.balance, doc.netPayable);
    }
    for (const item of doc.links) {
      const source = documentOf(item.id);
      const back = source.links.find(({ id }) => id === doc.id);
      if (back) back.number = done.number;
      if (item.direction === 'SOURCE' && source.fulfilmentStatus !== 'NOT_APPLICABLE') {
        source.fulfilmentStatus = 'COMPLETE';
      }
    }
    return keep(done);
  }),
];
