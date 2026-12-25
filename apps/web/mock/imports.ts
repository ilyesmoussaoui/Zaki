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
import { packOf } from './catalog.js';
import { found, matches, page, uuid, type Answer, type MockArea } from './kit.js';
import { SUPPLIERS, supplierOf } from './purchasing.js';
import { move } from './stock.js';
import { at, day, DEPOT_A, PRODUCTS, TODAY, TVA } from './world.js';

type File = api.ImportFile;
type Invoice = api.ImportInvoice;
type Paper = api.ImportChargeDocument;
type InvoiceBody = Omit<BodyOf<typeof api.importFiles.addInvoice>, 'version'>;
type PaperBody = Omit<BodyOf<typeof api.importFiles.addCharges>, 'version'>;

const cents = (value: string) => round(value, 2);
const dinars = (amount: string, rate: string) => cents(multiply(amount, rate));
/** In whole centimes; the largest part takes what rounding lost. */
function shareOut(amount: string, weights: readonly string[]): string[] {
  const all = sum(weights);
  const parts = weights.map((weight) => cents(quotient(multiply(amount, weight), all)));
  const largest = weights.reduce(
    (best, weight, index) => (compare(weight, weights[best] ?? '0') > 0 ? index : best),
    0,
  );
  const rest = subtract(amount, sum(parts));
  return parts.map((part, index) => (index === largest ? add(part, rest) : part));
}

const foreign = (
  code: string,
  legalName: string,
  currencyCode: string,
  address: string,
): api.Supplier => ({
  ...found(SUPPLIERS[0]),
  id: uuid(),
  code,
  legalName,
  legalNameAr: null,
  kind: 'FOREIGN',
  legalForm: null,
  rc: null,
  nif: null,
  address,
  wilayaCode: null,
  phone: null,
  currencyCode,
  balance: '0',
  missingForTva: [],
  isBlocked: false,
});
const local = (code: string, legalName: string, legalNameAr: string): api.Supplier => ({
  ...found(SUPPLIERS[0]),
  id: uuid(),
  code,
  legalName,
  legalNameAr,
  balance: '0',
});
/** Every name is invented. */
const COFFEE = foreign('E001', 'Torrefação Serra Alta Ltda', 'USD', 'Rua do Porto 210, Santos');
const SOAP = foreign('E002', 'Kordoba Temizlik Sanayi A.Ş.', 'EUR', 'Organize Sanayi, Mersin');
const SWEETS = foreign('E003', 'Dolciaria Valnera S.r.l.', 'EUR', 'Via dell’Industria 8, Parma');
const CARRIER = local('F010', 'SARL Transit El Marsa', 'ش.ذ.م.م عبور المرسى');
const SHIPPING = local('F011', 'EURL Maritime Bouzedjar', 'م.ذ.ش.و بحرية بوزجار');

const CURRENCIES: Answer<typeof api.exchangeRates.list>['currencies'] = [];
const files: File[] = [];
let count = 0;

/** Works out every figure of a file again, as the server does after each write. */
function counted(file: File): File {
  const lines = file.invoices.flatMap((invoice) => invoice.lines);
  const live = file.chargeDocuments.filter((paper) => paper.status !== 'CANCELLED');
  const charges = live.flatMap((paper) =>
    paper.charges
      .filter((charge) => charge.isCapitalised)
      .map((charge) => ({ ...charge, isEstimated: paper.status === 'ESTIMATE' })),
  );
  const missing = (['WEIGHT', 'VOLUME'] as const)
    .filter((measure) => charges.some((charge) => charge.allocationKey === measure))
    .flatMap((measure) =>
      lines
        .filter((line) => (measure === 'WEIGHT' ? line.weightKg : line.volumeM3) === null)
        .map((line) => ({ lineId: line.id, measure })),
    );
  const weights = (key: api.AllocationKey) =>
    lines.map(
      (line) =>
        ({
          VALUE: line.amountDzd,
          WEIGHT: line.weightKg ?? '0',
          VOLUME: line.volumeM3 ?? '0',
          QUANTITY: line.quantity,
        })[key],
    );
  const parts =
    missing.length > 0 || lines.length === 0
      ? null
      : charges.map((charge) => shareOut(charge.amountDzd, weights(charge.allocationKey)));
  lines.forEach((line, index) => {
    const own = parts && sum(parts.map((part) => part[index] ?? '0'));
    line.chargesDzd = own;
    line.landedDzd = own && add(line.amountDzd, own);
    line.landedUnitCost = line.landedDzd && quotient(line.landedDzd, line.quantity);
    line.coefficient = line.landedDzd && quotient(line.landedDzd, line.amountDzd);
  });
  const goodsDzd = sum(file.invoices.map((invoice) => invoice.amountDzd));
  const chargesDzd = sum(charges.map((charge) => charge.amountDzd));
  const landedDzd = add(goodsDzd, chargesDzd);
  const booked = sum(file.costings.map((row) => row.totalCost));
  const toCarry = file.receivedOn ? subtract(landedDzd, booked) : '0.0000';
  const kinds = [...new Set(charges.map(({ kind }) => kind))];
  return Object.assign(file, {
    goodsForeign: sum(file.invoices.map((invoice) => invoice.amountForeign)),
    goodsDzd,
    chargesDzd,
    landedDzd,
    coefficient: isZero(goodsDzd) ? null : quotient(landedDzd, goodsDzd),
    estimateCount: live.filter((paper) => paper.status === 'ESTIMATE').length,
    chargesByKind: kinds
      .map((kind) => {
        const own = charges.filter((charge) => charge.kind === kind);
        return {
          kind,
          amount: sum(own.map((charge) => charge.amountDzd)),
          isEstimated: own.some((charge) => charge.isEstimated),
        };
      })
      .toSorted((a, b) => compare(b.amount, a.amount)),
    missingMeasures: missing,
    toCarry,
    needsCarrying: !isZero(toCarry),
    ...(file.receivedOn || file.status === 'CANCELLED'
      ? {}
      : { status: file.arrivedOn ? 'CUSTOMS' : file.shippedOn ? 'IN_TRANSIT' : 'OPEN' }),
    version: file.version + 1,
  });
}

function invoiceOf(file: File, body: InvoiceBody, id = uuid()): Invoice {
  const lines = body.lines.map((line, index): Invoice['lines'][number] => {
    const product = found(PRODUCTS.find((item) => item.id === line.productId));
    const pack = packOf(product, line.packagingId ?? undefined);
    const amountForeign = cents(multiply(line.quantity, line.unitPriceForeign));
    return {
      id: uuid(),
      lineNo: index + 1,
      productId: product.id,
      sku: product.sku,
      nameFr: product.nameFr,
      nameAr: product.nameAr,
      hsCode: line.hsCode ?? null,
      packagingId: pack.id,
      packagingNameFr: pack.nameFr,
      packagingNameAr: pack.nameAr,
      packagingQuantity: line.quantity,
      quantity: multiply(line.quantity, pack.baseQuantity),
      baseUnit: product.unit.code,
      unitPriceForeign: line.unitPriceForeign,
      amountForeign,
      amountDzd: dinars(amountForeign, body.exchangeRate),
      weightKg: line.weightKg ?? null,
      volumeM3: line.volumeM3 ?? null,
      tracksLots: product.tracksLots ?? false,
      lotNumber: line.lotNumber ?? null,
      productionDate: line.productionDate ?? null,
      expiryDate: line.expiryDate ?? null,
      chargesDzd: null,
      landedDzd: null,
      landedUnitCost: null,
      coefficient: null,
    };
  });
  return {
    id,
    number: body.number,
    invoiceDate: body.invoiceDate,
    dueDate: body.dueDate ?? null,
    currencyCode: file.currencyCode,
    exchangeRate: body.exchangeRate,
    amountForeign: sum(lines.map((line) => line.amountForeign)),
    amountDzd: sum(lines.map((line) => line.amountDzd)),
    fileId: body.fileId ?? null,
    purchaseDocumentId: null,
    purchaseNumber: null,
    payment: null,
    lines,
  };
}
function paperOf(body: PaperBody, id = uuid()): Paper {
  const rate = body.exchangeRate ?? '1';
  const charges = body.charges.map((charge) => ({
    id: uuid(),
    kind: charge.kind,
    label: charge.label,
    amountForeign: charge.amount,
    amountDzd: dinars(charge.amount, rate),
    tvaCode: charge.tvaCode ?? null,
    isCapitalised: charge.kind !== 'INCOME_TAX_ADVANCE' && (charge.isCapitalised ?? true),
    allocationKey: charge.allocationKey ?? 'VALUE',
  }));
  const taxes =
    body.taxes ??
    Object.entries(TVA)
      .filter(([, percent]) => percent !== '0')
      .flatMap(([tvaCode, percent]) => {
        const own = charges.filter((charge) => charge.tvaCode === tvaCode);
        const baseHt = sum(own.map((charge) => charge.amountDzd));
        return own.length === 0
          ? []
          : [{ tvaCode, baseHt, tvaAmount: cents(quotient(multiply(baseHt, percent), '100')) }];
      });
  const totalHt = sum(charges.map((charge) => charge.amountDzd));
  const totalTva = sum(taxes.map((tax) => tax.tvaAmount));
  return {
    id,
    kind: body.kind,
    status: 'ESTIMATE',
    partnerId: body.partnerId ?? null,
    partnerName: body.partnerId ? supplierOf(body.partnerId).legalName : null,
    number: body.number ?? null,
    documentDate: body.documentDate ?? null,
    dueDate: body.dueDate ?? null,
    currencyCode: body.currencyCode ?? 'DZD',
    exchangeRate: rate,
    charges,
    taxes,
    totalHt,
    totalTva,
    totalTtc: add(totalHt, totalTva),
    purchaseDocumentId: null,
    purchaseNumber: null,
  };
}
let papers = 230;
const purchaseNumber = () => `FF-${TODAY.slice(0, 4)}-${String((papers += 1)).padStart(6, '0')}`;
function posted(paper: Paper): Paper {
  return Object.assign(paper, {
    status: 'POSTED',
    ...(paper.kind === 'SUPPLIER'
      ? { purchaseDocumentId: uuid(), purchaseNumber: purchaseNumber() }
      : {}),
  });
}

type Header = Omit<BodyOf<typeof api.importFiles.create>, 'supplierId'>;
function opened(supplier: api.Supplier, header: Header, days = 0): File {
  count += 1;
  const file: File = {
    id: uuid(),
    number: `IMP-${TODAY.slice(0, 4)}-${String(count).padStart(4, '0')}`,
    status: 'OPEN',
    supplierId: supplier.id,
    supplierName: supplier.legalName,
    incoterm: header.incoterm,
    currencyCode: header.currencyCode,
    warehouseId: header.warehouseId ?? DEPOT_A.id,
    domiciliationNo: header.domiciliationNo ?? null,
    bankName: header.bankName ?? null,
    d10Number: header.d10Number ?? null,
    d10Date: header.d10Date ?? null,
    customsOffice: header.customsOffice ?? null,
    customsRate: header.customsRate ?? null,
    billOfLading: header.billOfLading ?? null,
    containerNumbers: header.containerNumbers ?? [],
    originCountry: header.originCountry ?? null,
    shippedOn: header.shippedOn ?? null,
    arrivedOn: header.arrivedOn ?? null,
    clearedOn: header.clearedOn ?? null,
    notes: header.notes ?? null,
    receivedOn: null,
    goodsForeign: '0',
    goodsDzd: '0',
    chargesDzd: '0',
    landedDzd: '0',
    coefficient: null,
    estimateCount: 0,
    createdAt: at(days),
    version: 0,
    invoices: [],
    chargeDocuments: [],
    chargesByKind: [],
    missingMeasures: [],
    toCarry: '0',
    needsCarrying: false,
    costings: [],
  };
  files.unshift(file);
  return counted(file);
}
function costed(file: File, days = 0): File {
  const amount = subtract(file.landedDzd, sum(file.costings.map((row) => row.totalCost)));
  const first = file.costings.length === 0;
  const soldPart = first ? '0.0000' : cents(quotient(multiply(amount, '38'), '100'));
  file.costings.unshift({
    id: uuid(),
    costedOn: day(days),
    by: 'Karim Benali',
    totalCost: amount,
    stockPart: subtract(amount, soldPart),
    soldPart,
  });
  if (!first) file.status = 'COSTED';
  return counted(file);
}
function received(file: File, days = 0): File {
  Object.assign(file, { status: 'RECEIVED', receivedOn: day(days) });
  for (const invoice of file.invoices) {
    Object.assign(invoice, {
      purchaseDocumentId: uuid(),
      purchaseNumber: purchaseNumber(),
      payment: { remaining: invoice.amountDzd, unallocated: '0.0000', exchangeDifference: null },
    });
  }
  return costed(file, days);
}

const line = (
  sku: string,
  quantity: string,
  unitPriceForeign: string,
  weightKg: string | null,
  volumeM3: string | null,
  hsCode: string,
  lot: [string, number] | null = null,
): InvoiceBody['lines'][number] => ({
  productId: found(PRODUCTS.find((item) => item.sku === sku)).id,
  packagingId: null,
  quantity,
  unitPriceForeign,
  weightKg,
  volumeM3,
  hsCode,
  lotNumber: lot?.[0] ?? null,
  expiryDate: lot ? day(lot[1]) : null,
});
const charge = (
  kind: api.ImportChargeKind,
  label: string,
  amount: string,
  extra: Partial<PaperBody['charges'][number]> = {},
): PaperBody['charges'][number] => ({ kind, label, amount, ...extra });

function seed() {
  SUPPLIERS.push(COFFEE, SOAP, SWEETS, CARRIER, SHIPPING);

  const done = opened(
    SWEETS,
    {
      incoterm: 'CIF',
      currencyCode: 'EUR',
      shippedOn: day(-96),
      arrivedOn: day(-88),
      d10Number: '16-3-018842',
      d10Date: day(-86),
      customsRate: '151.8420',
    },
    -120,
  );
  done.invoices.push(
    invoiceOf(done, {
      number: '2026/1184',
      invoiceDate: day(-98),
      exchangeRate: '151.4310',
      lines: [line('GAU-0090', '620', '6.85', '1860', '31.2', '1905 32 00', ['VN2607', 210])],
    }),
  );
  done.chargeDocuments.push(
    posted(
      paperOf({
        kind: 'CUSTOMS',
        number: '16-3-018842',
        documentDate: day(-86),
        charges: [
          charge('CUSTOMS_DUTY', 'Droits de douane', '193463.90'),
          charge('CUSTOMS_OTHER', 'Contribution de solidarité', '19346.39'),
        ],
        taxes: [{ tvaCode: 'TVA19', baseHt: '857690.02', tvaAmount: '162961.10' }],
      }),
    ),
  );
  received(counted(done), -80);
  done.invoices.forEach((invoice) => {
    invoice.payment = {
      remaining: '0.0000',
      unallocated: '0.0000',
      exchangeDifference: '4210.3300',
    };
  });
  done.status = 'CLOSED';

  const coffee = opened(
    COFFEE,
    {
      incoterm: 'FOB',
      currencyCode: 'USD',
      shippedOn: day(-52),
      arrivedOn: day(-21),
      clearedOn: day(-15),
      d10Number: '16-3-024417',
      d10Date: day(-17),
      customsOffice: 'Alger Port',
      customsRate: '129.8450',
      billOfLading: 'SSZALG0083127',
      containerNumbers: ['TGHU4471803'],
      originCountry: 'BR',
      bankName: 'BNA, agence Hussein Dey',
      domiciliationNo: '160301/2026/4/00218',
    },
    -70,
  );
  coffee.invoices.push(
    invoiceOf(coffee, {
      number: 'EXP-4471',
      invoiceDate: day(-55),
      dueDate: day(35),
      exchangeRate: '129.4120',
      lines: [
        line('CAF-0250', '900', '31.20', '5940', '24.6', '0901 21 00', ['L26-0911', 520]),
        line('JUS-1000', '700', '3.45', '4410', '11.8', '2202 99 00', ['OR-7718', 300]),
      ],
    }),
  );
  coffee.chargeDocuments.push(
    posted(
      paperOf({
        kind: 'CUSTOMS',
        number: '16-3-024417',
        documentDate: day(-17),
        charges: [
          charge('CUSTOMS_DUTY', 'Droits de douane', '1246820.40'),
          charge('CUSTOMS_OTHER', 'Contribution de solidarité', '124682.04'),
          charge('INCOME_TAX_ADVANCE', 'Précompte IBS', '117184.20', { isCapitalised: false }),
        ],
        taxes: [{ tvaCode: 'TVA19', baseHt: '5527569.84', tvaAmount: '1050238.27' }],
      }),
    ),
    posted(
      paperOf({
        kind: 'SUPPLIER',
        partnerId: SHIPPING.id,
        number: 'FM-0917',
        documentDate: day(-20),
        charges: [
          charge('FREIGHT', 'Fret Santos - Alger, un conteneur 40 pieds', '412500.00', {
            allocationKey: 'WEIGHT',
          }),
        ],
      }),
    ),
    paperOf({
      kind: 'SUPPLIER',
      charges: [
        charge('TRANSIT', 'Honoraires du transitaire', '60000.00', { tvaCode: 'TVA19' }),
        charge('INLAND_TRANSPORT', 'Camion port - Oued Smar', '38000.00', {
          tvaCode: 'TVA9',
          allocationKey: 'WEIGHT',
        }),
      ],
    }),
  );
  received(counted(coffee), -14);
  const estimate = found(coffee.chargeDocuments[2]);
  coffee.chargeDocuments[2] = posted(
    paperOf(
      {
        kind: 'SUPPLIER',
        partnerId: CARRIER.id,
        number: 'T-2208',
        documentDate: day(-3),
        charges: [
          charge('TRANSIT', 'Honoraires du transitaire', '68400.00', { tvaCode: 'TVA19' }),
          charge('INLAND_TRANSPORT', 'Camion port - Oued Smar', '38000.00', {
            tvaCode: 'TVA9',
            allocationKey: 'WEIGHT',
          }),
          charge('DEMURRAGE', 'Surestaries, 4 jours', '52800.00', { allocationKey: 'WEIGHT' }),
        ],
      },
      estimate.id,
    ),
  );
  counted(coffee);

  const soap = opened(
    SOAP,
    {
      incoterm: 'FOB',
      currencyCode: 'EUR',
      shippedOn: day(-16),
      arrivedOn: day(-5),
      d10Number: '16-3-026905',
      d10Date: day(-2),
      customsOffice: 'Alger Port',
      customsRate: '152.4180',
      billOfLading: 'MRSALG2216640',
      containerNumbers: ['MSKU7730915', 'TCLU5508214'],
      originCountry: 'TR',
      bankName: 'BNA, agence Hussein Dey',
      domiciliationNo: '160301/2026/4/00251',
    },
    -38,
  );
  soap.invoices.push(
    invoiceOf(soap, {
      number: 'KT-26-1093',
      invoiceDate: day(-18),
      dueDate: day(42),
      exchangeRate: '151.9660',
      lines: [
        line('SAV-0400', '1400', '7.60', '11900', '18.2', '3401 11 00'),
        line('LES-3000', '1650', '10.40', '20790', '42.9', '3402 50 00'),
      ],
    }),
  );
  soap.chargeDocuments.push(
    paperOf({
      kind: 'SUPPLIER',
      partnerId: SHIPPING.id,
      charges: [
        charge('FREIGHT', 'Fret Mersin - Alger, deux conteneurs', '386000.00', {
          allocationKey: 'VOLUME',
        }),
        charge('INSURANCE', 'Assurance maritime', '21400.00'),
      ],
    }),
    paperOf({
      kind: 'SUPPLIER',
      partnerId: CARRIER.id,
      charges: [
        charge('PORT', 'Manutention et magasinage', '94500.00', {
          tvaCode: 'TVA19',
          allocationKey: 'WEIGHT',
        }),
      ],
    }),
  );
  counted(soap);

  const onTheWay = opened(
    SWEETS,
    {
      incoterm: 'CIF',
      currencyCode: 'EUR',
      shippedOn: day(-3),
      billOfLading: 'GOAALG0091182',
      originCountry: 'IT',
    },
    -11,
  );
  onTheWay.invoices.push(
    invoiceOf(onTheWay, {
      number: '2026/1407',
      invoiceDate: day(-5),
      exchangeRate: '152.1040',
      lines: [
        line('GAU-0090', '840', '6.90', '2520', '42.3', '1905 32 00'),
        line('COU-1000', '300', '8.10', '3090', '6.4', '1902 40 00'),
      ],
    }),
  );
  counted(onTheWay);
  opened(COFFEE, { incoterm: 'CFR', currencyCode: 'USD', originCountry: 'BR' }, -1);

  CURRENCIES.push(
    {
      code: 'DZD',
      nameFr: 'Dinar algérien',
      nameAr: 'دينار جزائري',
      symbol: 'DA',
      invoiceRate: null,
      customsRate: null,
    },
    {
      code: 'EUR',
      nameFr: 'Euro',
      nameAr: 'أورو',
      symbol: '€',
      invoiceRate: { date: day(-5), rate: '152.1040' },
      customsRate: { date: day(-2), rate: '152.4180' },
    },
    {
      code: 'USD',
      nameFr: 'Dollar américain',
      nameAr: 'دولار أمريكي',
      symbol: '$',
      invoiceRate: { date: day(-55), rate: '129.4120' },
      customsRate: { date: day(-17), rate: '129.8450' },
    },
    {
      code: 'CNY',
      nameFr: 'Yuan chinois',
      nameAr: 'يوان صيني',
      symbol: '¥',
      invoiceRate: null,
      customsRate: null,
    },
  );
}
seed();

const fileOf = (id: string, version?: number): File => {
  const file = found(files.find((item) => item.id === id));
  if (version !== undefined && file.version !== version) {
    throw new MockProblem('resource.version_conflict');
  }
  return file;
};
/** A copy, so that the screen sees a change only when it asks again. */
const shown = (file: File): File => structuredClone(file);
const replace = <Part extends { id: string }>(parts: Part[], part: Part) => {
  const index = parts.findIndex(({ id }) => id === part.id);
  if (index < 0) parts.push(part);
  else parts[index] = part;
};
const partOf = <Part extends { id: string }>(parts: Part[], id: string): Part =>
  found(parts.find((part) => part.id === id));

export const imports: MockArea = () => [
  route(api.importFiles.list, ({ query }) =>
    page(
      files.filter(
        (file) =>
          (query.state === 'ALL' ||
            (query.state === 'CLOSED' || query.state === 'CANCELLED'
              ? file.status === query.state
              : file.status !== 'CLOSED' && file.status !== 'CANCELLED')) &&
          matches(query.q, file.number, file.supplierName, file.d10Number, file.billOfLading),
      ),
    ),
  ),
  route(api.importFiles.get, ({ params }) => shown(fileOf(params.id))),
  route(api.importFiles.create, ({ body: { supplierId, ...header } }) =>
    shown(opened(supplierOf(supplierId), header)),
  ),
  route(api.importFiles.update, ({ params, body: { version, supplierId, ...header } }) => {
    const file = fileOf(params.id, version);
    Object.assign(
      file,
      header,
      supplierId ? { supplierId, supplierName: supplierOf(supplierId).legalName } : {},
    );
    return shown(counted(file));
  }),
  route(api.importFiles.cancel, ({ params, body }) => {
    const file = fileOf(params.id, body.version);
    if (file.chargeDocuments.some((paper) => paper.status === 'POSTED')) {
      throw new MockProblem('imports.has_posted_charges');
    }
    file.status = 'CANCELLED';
    return shown(counted(file));
  }),
  route(api.importFiles.addInvoice, ({ params, body: { version, ...body } }) => {
    const file = fileOf(params.id, version);
    file.invoices.push(invoiceOf(file, body));
    return shown(counted(file));
  }),
  route(api.importFiles.updateInvoice, ({ params, body: { version, ...body } }) => {
    const file = fileOf(params.id, version);
    replace(file.invoices, invoiceOf(file, body, params.partId));
    return shown(counted(file));
  }),
  route(api.importFiles.removeInvoice, ({ params, body }) => {
    const file = fileOf(params.id, body.version);
    file.invoices = file.invoices.filter(({ id }) => id !== params.partId);
    return shown(counted(file));
  }),
  route(api.importFiles.addCharges, ({ params, body: { version, ...body } }) => {
    const file = fileOf(params.id, version);
    file.chargeDocuments.push(paperOf(body));
    return shown(counted(file));
  }),
  route(api.importFiles.updateCharges, ({ params, body: { version, ...body } }) => {
    const file = fileOf(params.id, version);
    replace(file.chargeDocuments, paperOf(body, params.partId));
    return shown(counted(file));
  }),
  route(api.importFiles.removeCharges, ({ params, body }) => {
    const file = fileOf(params.id, body.version);
    file.chargeDocuments = file.chargeDocuments.filter(({ id }) => id !== params.partId);
    return shown(counted(file));
  }),
  route(api.importFiles.postCharges, ({ params, body }) => {
    const file = fileOf(params.id, body.version);
    posted(partOf(file.chargeDocuments, params.partId));
    return shown(counted(file));
  }),
  route(api.importFiles.cancelCharges, ({ params, body }) => {
    const file = fileOf(params.id, body.version);
    partOf(file.chargeDocuments, params.partId).status = 'CANCELLED';
    return shown(counted(file));
  }),
  route(api.importFiles.receive, ({ params, body }) => {
    const file = fileOf(params.id, body.version);
    if (file.missingMeasures.length > 0) throw new MockProblem('imports.measure_missing');
    const lines = file.invoices.flatMap((invoice) => invoice.lines);
    const bare = lines.find(
      (item) => item.tracksLots && !(item.lotNumber && (item.expiryDate ?? item.productionDate)),
    );
    if (bare) throw new MockProblem('inventory.lot_required', { params: { sku: bare.sku } });
    for (const item of lines) {
      const product = found(PRODUCTS.find(({ id }) => id === item.productId));
      move(product, file.warehouseId ?? DEPOT_A.id, item.quantity, 'PURCHASE_RECEIPT', file.number);
    }
    return shown(received(file));
  }),
  route(api.importFiles.carryCost, ({ params, body }) =>
    shown(costed(fileOf(params.id, body.version))),
  ),
  route(api.importFiles.close, ({ params, body }) => {
    const file = fileOf(params.id, body.version);
    file.status = 'CLOSED';
    return shown(counted(file));
  }),
  route(api.importFiles.reopen, ({ params, body }) => {
    const file = fileOf(params.id, body.version);
    file.status = 'COSTED';
    return shown(counted(file));
  }),
  route(api.importFiles.settleExchange, ({ params, body }) => {
    const file = fileOf(params.id, body.version);
    const { payment } = partOf(file.invoices, params.partId);
    if (!payment) throw new MockProblem('imports.no_exchange_difference');
    payment.exchangeDifference = body.amount;
    if (compare(body.amount, '0') < 0) {
      payment.remaining = subtract(payment.remaining, negate(body.amount));
    }
    return shown(counted(file));
  }),
  route(api.landedCosts.list, () =>
    page(
      files
        .filter((file) => file.receivedOn !== null)
        .flatMap((file) =>
          file.invoices.flatMap((invoice) =>
            invoice.lines.map((item) => ({
              id: item.id,
              importFileId: file.id,
              importNumber: file.number,
              supplierName: file.supplierName,
              receivedOn: file.receivedOn ?? TODAY,
              productId: item.productId,
              sku: item.sku,
              nameFr: item.nameFr,
              nameAr: item.nameAr,
              baseUnit: item.baseUnit,
              quantity: item.quantity,
              currencyCode: invoice.currencyCode,
              unitPriceForeign: quotient(item.amountForeign, item.quantity),
              exchangeRate: invoice.exchangeRate,
              landedUnitCost: item.landedUnitCost ?? '0',
              coefficient: item.coefficient,
            })),
          ),
        ),
    ),
  ),
  route(api.exchangeRates.list, () => ({ currencies: CURRENCIES })),
];
