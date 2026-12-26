import { Decimal } from 'decimal.js';
import type {
  CustomerStatementPrintInput,
  PaymentReceiptPrintInput,
  PrintSnapshotInput,
  PurchaseDocumentPrintInput,
  SalesDocumentPrintInput,
  StockSlipPrintInput,
  ZClosingPrintInput,
} from '../model/index.js';

/**
 * Invented documents, with figures that add up. Used to test a tenant template before it is
 * published, to show it in the editor, and by the tests. No real company appears here.
 */

const HASH = '9f3c41ab77e0d25c18b6f0a4c3927de15566aa01b2c4d8e7f9013a5b7c6d2e4f';
const proof = (sequenceNo: string) => ({ sequenceNo, recordHash: HASH });

export const sampleSeller = {
  legalName: 'SARL Tell Négoce',
  legalNameAr: 'ش.ذ.م.م تل للتجارة',
  legalForm: 'SARL',
  activity: 'commerce de gros alimentaire',
  address: 'Zone d’activité, lot 14, Oued Smar, Alger',
  addressAr: 'منطقة النشاط، القطعة 14، وادي السمار، الجزائر',
  rc: '16/00-0000123 B 19',
  nif: '000016000012345',
  nis: '000016010001234',
  ai: '16000000123',
  shareCapital: '10000000.0000',
  phone: '000 00 00 00',
};
export const sampleBuyer = {
  legalName: 'EURL Supérette El Yasmine',
  legalNameAr: 'م.ذ.ش.و سوبيرات الياسمين',
  legalForm: 'EURL',
  activity: 'alimentation générale',
  address: 'Cité 200 Logements, Blida',
  addressAr: 'حي 200 مسكن، البليدة',
  rc: '09/00-0000456 B 21',
  nif: '000009000045678',
  nis: '000009010004567',
  ai: '09000000456',
};

type Line = SalesDocumentPrintInput['lines'][number];
const line = (
  reference: string,
  description: string,
  descriptionAr: string,
  packagingLabel: string,
  quantity: string,
  unitPriceHt: string,
  tvaRate: string,
  lineHt: string,
  extra: Partial<Line> = {},
): Line => ({
  ...{ reference, description, descriptionAr, packagingLabel, quantity, unitPriceHt },
  ...{ tvaRate, lineHt },
  ...extra,
});

/** The approved invoice of docs/design/screens/A4Facture.png, paid in cash at once. */
export const sampleFacture: SalesDocumentPrintInput = {
  type: 'SALES_DOCUMENT',
  documentType: 'FACTURE',
  number: 'FAC-2026-004812',
  issueDate: '2026-12-24',
  seller: sampleSeller,
  buyer: sampleBuyer,
  sources: [{ documentType: 'BL', number: 'BL-2026-003391', issueDate: '2026-12-24' }],
  lines: [
    line(
      'CAF-0250',
      'Café moulu 250 g',
      'قهوة مطحونة 250 غ',
      'Carton × 24',
      '10',
      '5640',
      '19',
      '56400',
    ),
    line(
      'TOM-0800',
      'Concentré de tomate 800 g',
      'طماطم مركزة 800 غ',
      'Carton × 12',
      '25',
      '3180',
      '19',
      '77910',
      { discountRate: '2' },
    ),
    line(
      'JUS-1000',
      'Boisson orange 1 L',
      'مشروب برتقال 1 ل',
      'Fardeau × 6',
      '60',
      '690',
      '19',
      '41400',
    ),
    line(
      'COU-1000',
      'Couscous moyen 1 kg',
      'كسكس متوسط 1 كغ',
      'Carton × 10',
      '30',
      '1250',
      '9',
      '37500',
    ),
    line(
      'SAV-0400',
      'Savon de ménage 400 g',
      'صابون منزلي 400 غ',
      'Carton × 20',
      '12',
      '1900',
      '19',
      '22800',
    ),
    line(
      'LES-3000',
      'Lessive poudre 3 kg',
      'مسحوق غسيل 3 كغ',
      'Carton × 4',
      '20',
      '2360',
      '19',
      '47200',
    ),
    line(
      'GAU-0090',
      'Gaufrettes vanille 90 g',
      'غوفريط فانيلا 90 غ',
      'Carton × 24',
      '30',
      '1440',
      '19',
      '43200',
    ),
    line(
      'GAU-0090',
      'Gaufrettes vanille 90 g',
      'غوفريط فانيلا 90 غ',
      'Carton × 24',
      '3',
      '1440',
      '19',
      '0',
      { discountRate: '100', isFreeGoods: true },
    ),
    line(
      'EAU-1500',
      'Eau minérale 1,5 L',
      'ماء معدني 1.5 ل',
      'Fardeau × 6',
      '80',
      '168',
      '19',
      '13440',
    ),
  ],
  taxes: [
    { tvaRate: '19', baseHt: '302350', tvaAmount: '57446.5' },
    { tvaRate: '9', baseHt: '37500', tvaAmount: '3375' },
  ],
  totalHt: '339850',
  totalTva: '60821.5',
  totalTtc: '400671.5',
  stampDuty: '8014',
  netPayable: '408685.5',
  payment: { mode: 'CASH', date: '2026-12-24', isCollected: true },
  proof: proof('18204'),
};

/** Its BL was paid in cash on the road: nothing more to collect, and no second stamp duty. */
export const samplePrepaidFacture: SalesDocumentPrintInput = {
  ...sampleFacture,
  stampDuty: '0',
  netPayable: '400671.5',
  payment: { mode: 'CASH', date: '2026-12-22', isCollected: true },
  prepayments: [
    {
      number: 'REC-V03-2026-000017',
      issueDate: '2026-12-22',
      amount: '400671.5',
      stampDuty: '8014',
    },
  ],
};

export const sampleCancelledFacture: SalesDocumentPrintInput = {
  ...sampleFacture,
  cancelledBy: { number: 'AVO-2026-000093', issueDate: '2026-12-24' },
};

/**
 * Every optional mention at once: discount, exemption, lots, deposits, transport, monthly BLs.
 * The amounts are the worked invoice of fiscal-dz.md 5.4.
 */
export const sampleFullFacture: SalesDocumentPrintInput = {
  type: 'SALES_DOCUMENT',
  documentType: 'FACTURE',
  number: 'FAC-2027-000124',
  issueDate: '2027-02-01',
  period: { start: '2027-01-01', end: '2027-01-31' },
  seller: sampleSeller,
  buyer: sampleBuyer,
  sources: ['04', '07', '11', '14', '18', '21', '25', '28'].map((day, index) => ({
    documentType: 'BL',
    number: `BL-V03-2027-${(index + 41).toString().padStart(6, '0')}`,
    issueDate: `2027-01-${day}`,
  })),
  lines: [
    line(
      'HUI-0500',
      'Huile de table 5 L',
      'زيت المائدة 5 ل',
      'Bidon',
      '120',
      '85.5',
      '19',
      '10054.8',
      {
        globalDiscountShare: '205.2',
        lots: [{ code: 'L26-1140', expiryDate: '2028-03-31' }],
      },
    ),
    line(
      'SEM-0100',
      'Semoule fine 1 kg',
      'سميد رقيق 1 كغ',
      'Sac',
      '36',
      '142.375',
      '9',
      '5022.99',
      {
        globalDiscountShare: '102.51',
      },
    ),
    line('FRO-0200', 'Fromage à la coupe', 'جبن بالوزن', 'Kg', '7.25', '318.4567', '19', '2149.5', {
      discountRate: '5',
      globalDiscountShare: '43.87',
      lots: [
        { code: 'F-0098', expiryDate: '2027-03-12' },
        { code: 'F-0101', expiryDate: '2027-03-20' },
      ],
    }),
    line(
      'LAI-0100',
      'Lait en sachet 1 L',
      'حليب في كيس 1 ل',
      'Sachet',
      '24',
      '61.2345',
      '0',
      '1440.24',
      {
        globalDiscountShare: '29.39',
        customFields: [{ key: 'rayon', labelFr: 'Rayon', labelAr: 'الجناح', value: 'Frais' }],
      },
    ),
  ],
  taxes: [
    { tvaRate: '19', baseHt: '12204.3', tvaAmount: '2318.82' },
    { tvaRate: '9', baseHt: '5022.99', tvaAmount: '452.07' },
    {
      tvaRate: '0',
      baseHt: '1440.24',
      tvaAmount: '0',
      exemptionReason: 'produit de première nécessité',
    },
  ],
  globalDiscountAmount: '380.97',
  totalHt: '18667.53',
  totalTva: '2770.89',
  totalTtc: '21438.42',
  deposits: [
    {
      label: 'Casier 12 bouteilles',
      labelAr: 'صندوق 12 قارورة',
      quantity: '6',
      unitDeposit: '250',
      amount: '1500',
    },
  ],
  netPayable: '22938.42',
  dueDate: '2027-03-03',
  payment: { mode: 'CHECK', reference: 'BNA 0045821', date: '2027-03-03' },
  transport: {
    driverName: 'Karim B.',
    driverIdNumber: '100000000000000001',
    vehiclePlate: '00123-126-16',
    authorizationNo: 'DCW/16/2026/114',
    authorizationDate: '2026-11-02',
  },
  deliveryAddress: 'Cité 200 Logements, local 3, Blida',
  customerOrderRef: 'CMD-778',
  notes: 'Livraison le matin uniquement.',
  customFields: [{ key: 'secteur', labelFr: 'Secteur', labelAr: 'القطاع', value: 'Blida centre' }],
  proof: proof('204'),
};

/** Sold on credit with cash planned: no amount of stamp duty, only the sentence. */
export const sampleBl: SalesDocumentPrintInput = {
  ...sampleFullFacture,
  documentType: 'BL',
  number: 'BL-V03-2027-000041',
  issueDate: '2027-01-04',
  period: null,
  sources: [{ documentType: 'BC', number: 'BC-2027-000019', issueDate: '2027-01-03' }],
  dueDate: null,
  payment: { mode: 'CASH', date: '2027-02-03' },
  deposits: [],
  netPayable: '21438.42',
  proof: proof('57'),
};

/** Second worked avoir of fiscal-dz.md 5.6, refunded in cash. */
export const sampleAvoir: SalesDocumentPrintInput = {
  type: 'SALES_DOCUMENT',
  documentType: 'AVOIR',
  number: 'AVO-2027-000002',
  issueDate: '2027-02-09',
  seller: sampleSeller,
  buyer: sampleBuyer,
  corrects: { number: 'FAC-2027-000124', issueDate: '2027-02-01' },
  avoirReason: 'RETURN',
  lines: [
    line(
      'HUI-0500',
      'Huile de table 5 L',
      'زيت المائدة 5 ل',
      'Bidon',
      '70',
      '85.5',
      '19',
      '5865.3',
      {
        globalDiscountShare: '119.7',
      },
    ),
  ],
  taxes: [{ tvaRate: '19', baseHt: '5865.3', tvaAmount: '1114.4' }],
  globalDiscountAmount: '119.7',
  totalHt: '5865.3',
  totalTva: '1114.4',
  totalTtc: '6979.7',
  stampDuty: '70',
  netPayable: '7049.7',
  payment: { mode: 'CASH', date: '2027-02-09', isCollected: true },
  proof: proof('231'),
};

const ARTICLES: readonly [string, string][] = [
  ['Café moulu 250 g', 'قهوة مطحونة 250 غ'],
  ['Concentré de tomate 800 g', 'طماطم مركزة 800 غ'],
  ['Boisson orange 1 L', 'مشروب برتقال 1 ل'],
  ['Savon de ménage 400 g', 'صابون منزلي 400 غ'],
];

/** A document of any length, to look at page breaks. */
export function sampleLongFacture(count: number): SalesDocumentPrintInput {
  const lines = Array.from({ length: count }, (_, index): Line => {
    const [description = '', descriptionAr = ''] = ARTICLES[index % ARTICLES.length] ?? [];
    const quantity = (index % 9) + 2;
    const price = new Decimal(180).plus(index * 7);
    return line(
      `ART-${(index + 1).toString().padStart(4, '0')}`,
      description,
      descriptionAr,
      'Carton × 12',
      quantity.toString(),
      price.toFixed(),
      '19',
      price.times(quantity).toFixed(2),
    );
  });
  const totalHt = lines.reduce((total, item) => total.plus(item.lineHt), new Decimal(0));
  const tva = totalHt.times(19).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const ttc = totalHt.plus(tva).toFixed(2);
  return {
    ...sampleFacture,
    number: 'FAC-2026-004813',
    sources: [],
    lines,
    taxes: [{ tvaRate: '19', baseHt: totalHt.toFixed(2), tvaAmount: tva.toFixed(2) }],
    totalHt: totalHt.toFixed(2),
    totalTva: tva.toFixed(2),
    totalTtc: ttc,
    stampDuty: '0',
    netPayable: ttc,
    dueDate: '2027-01-23',
    payment: { mode: 'ON_CREDIT', date: '2027-01-23' },
  };
}

export const sampleDevis: SalesDocumentPrintInput = {
  ...sampleFacture,
  documentType: 'DEVIS',
  number: 'DEV-2026-000310',
  sources: [],
  validUntil: '2027-01-23',
  stampDuty: '0',
  netPayable: '400671.5',
  payment: null,
  proof: null,
};
export const sampleBc: SalesDocumentPrintInput = {
  ...sampleDevis,
  documentType: 'BC',
  number: 'BC-2026-000877',
  validUntil: null,
  deliveryDate: '2026-12-27',
  customerOrderRef: 'CMD-778',
};
export const sampleDraft: SalesDocumentPrintInput = {
  ...sampleFacture,
  number: null,
  proof: null,
};

export const samplePaymentReceipt: PaymentReceiptPrintInput = {
  type: 'PAYMENT_RECEIPT',
  number: 'REC-2027-000318',
  issueDate: '2027-02-10',
  company: sampleSeller,
  partner: sampleBuyer,
  mode: 'CASH',
  amount: '49260.5',
  stampDuty: '739.5',
  total: '50000',
  allocations: [
    { number: 'FAC-2027-000098', issueDate: '2027-01-20', amount: '31500' },
    { number: 'FAC-2027-000113', issueDate: '2027-01-27', amount: '15260.5' },
  ],
  unallocated: '2500',
  balanceAfter: '118400',
  cashier: 'Nadia K.',
  proof: proof('240'),
};
export const sampleCheckReceipt: PaymentReceiptPrintInput = {
  ...samplePaymentReceipt,
  number: 'REC-2027-000319',
  mode: 'CHECK',
  reference: '0045821',
  bank: 'BNA, agence Blida',
  dueDate: '2027-03-03',
  stampDuty: '0',
  total: '49260.5',
};
/** Cash given back to a client, with the stamp duty. */
export const sampleRefund: PaymentReceiptPrintInput = {
  ...samplePaymentReceipt,
  direction: 'REFUNDED',
  number: 'REM-2027-000004',
  label: 'Retour de marchandises',
  amount: '6979.7',
  stampDuty: '0',
  stampCredit: '70',
  total: '7049.7',
  allocations: [{ number: 'AVO-2027-000002', issueDate: '2027-02-09', amount: '6979.7' }],
  unallocated: '0',
  balanceAfter: null,
};
/** An expense whose beneficiary is not in the files. */
export const sampleExpense: PaymentReceiptPrintInput = {
  ...samplePaymentReceipt,
  direction: 'PAID',
  number: 'DEP-2027-000011',
  partner: null,
  label: 'Carburant, camion 00123-126-16',
  amount: '4200',
  stampDuty: '0',
  total: '4200',
  allocations: [],
  unallocated: '0',
  balanceAfter: null,
};

export const samplePurchaseOrder: PurchaseDocumentPrintInput = {
  type: 'PURCHASE_DOCUMENT',
  documentType: 'BON_COMMANDE',
  number: 'CF-2027-000052',
  issueDate: '2027-02-02',
  expectedDate: '2027-02-08',
  company: sampleSeller,
  supplier: {
    ...sampleBuyer,
    legalName: 'SPA Conserverie du Sahel',
    legalNameAr: null,
    legalForm: 'SPA',
  },
  deliveryAddress: 'Dépôt central, Oued Smar',
  lines: [
    {
      reference: 'TOM-0800',
      supplierReference: 'CS-800',
      description: 'Concentré de tomate 800 g',
      descriptionAr: 'طماطم مركزة 800 غ',
      packagingLabel: 'Carton × 12',
      quantity: '400',
      unitPriceHt: '2926',
      lineHt: '1170400',
      tvaRate: '19',
    },
    {
      reference: 'TOM-0400',
      supplierReference: 'CS-400',
      description: 'Concentré de tomate 400 g',
      descriptionAr: 'طماطم مركزة 400 غ',
      packagingLabel: 'Carton × 24',
      quantity: '150',
      unitPriceHt: '2980',
      lineHt: '447000',
      tvaRate: '19',
    },
  ],
  totals: { totalHt: '1617400', totalTva: '307306', totalTtc: '1924706' },
};
export const sampleGoodsReceipt: PurchaseDocumentPrintInput = {
  ...samplePurchaseOrder,
  documentType: 'BON_RECEPTION',
  number: 'BR-2027-000047',
  issueDate: '2027-02-08',
  expectedDate: null,
  sources: [{ number: 'CF-2027-000052', issueDate: '2027-02-02' }],
  lines: samplePurchaseOrder.lines.map((item) => ({
    ...item,
    unitPriceHt: null,
    lineHt: null,
    tvaRate: null,
    lots: [{ code: 'S27-011', expiryDate: '2029-01-31' }],
  })),
  totals: null,
};

export const sampleLoading: StockSlipPrintInput = {
  type: 'STOCK_SLIP',
  slipType: 'LOADING',
  number: 'BCH-2027-000031',
  issueDate: '2027-02-10',
  company: sampleSeller,
  from: { name: 'Dépôt central', nameAr: 'المخزن المركزي', address: 'Oued Smar, Alger' },
  to: { name: 'Camion V03', nameAr: 'الشاحنة V03' },
  transport: {
    driverName: 'Karim B.',
    driverIdNumber: '100000000000000001',
    vehiclePlate: '00123-126-16',
    authorizationNo: 'DCW/16/2026/114',
    authorizationDate: '2026-11-02',
  },
  route: 'Blida centre',
  tourNumber: 'T-2027-0088',
  openingCash: '10000',
  lines: [
    {
      reference: 'CAF-0250',
      description: 'Café moulu 250 g',
      descriptionAr: 'قهوة مطحونة 250 غ',
      packagingLabel: 'Carton × 24',
      packagingLabelAr: 'كرتون × 24',
      packagingQuantity: '20',
      baseQuantity: '480',
      baseUnit: 'pièces',
      baseUnitAr: 'قطعة',
      lots: [{ code: 'C26-090', expiryDate: '2027-11-30' }],
    },
    {
      reference: 'JUS-1000',
      description: 'Boisson orange 1 L',
      descriptionAr: 'مشروب برتقال 1 ل',
      packagingLabel: 'Fardeau × 6',
      packagingQuantity: '90',
      baseQuantity: '540',
      baseUnit: 'pièces',
    },
    {
      reference: 'EAU-1500',
      description: 'Eau minérale 1,5 L',
      descriptionAr: 'ماء معدني 1.5 ل',
      packagingLabel: 'Fardeau × 6',
      packagingQuantity: '120',
      baseQuantity: '720',
      baseUnit: 'pièces',
    },
  ],
  proof: proof('238'),
};
export const sampleTransfer: StockSlipPrintInput = {
  ...sampleLoading,
  slipType: 'TRANSFER',
  number: 'BT-2027-000012',
  to: { name: 'Dépôt Blida', nameAr: 'مخزن البليدة', address: 'Zone industrielle, Blida' },
  route: null,
  tourNumber: null,
  openingCash: null,
};

export const sampleStatement: CustomerStatementPrintInput = {
  type: 'CUSTOMER_STATEMENT',
  company: sampleSeller,
  customer: sampleBuyer,
  from: '2027-01-01',
  to: '2027-01-31',
  openingBalance: '84500',
  entries: [
    {
      date: '2027-01-05',
      kind: 'PAYMENT',
      reference: 'REC-2027-000011',
      label: 'Chèque BNA 0045790',
      amount: '-60000',
    },
    {
      date: '2027-01-12',
      dueDate: '2027-02-11',
      kind: 'FACTURE',
      reference: 'FAC-2027-000041',
      amount: '96740.5',
    },
    {
      date: '2027-01-14',
      kind: 'BOUNCED_CHECK',
      reference: 'REC-2027-000011',
      label: 'Chèque BNA 0045790 rejeté',
      amount: '60000',
    },
    {
      date: '2027-01-15',
      kind: 'AVOIR',
      reference: 'AVO-2027-000001',
      label: 'Retour de marchandise',
      amount: '-4985.51',
    },
    {
      date: '2027-01-20',
      dueDate: '2027-02-19',
      kind: 'FACTURE',
      reference: 'FAC-2027-000098',
      amount: '31500',
    },
    {
      date: '2027-01-29',
      kind: 'PAYMENT',
      reference: 'REC-2027-000094',
      label: 'Espèces',
      amount: '-40000',
    },
  ],
  closingBalance: '167754.99',
  uninvoicedDeliveries: '23800',
  aging: {
    notDue: '123254.99',
    days0To30: '20000',
    days31To60: '24500',
    days61To90: '0',
    over90: '0',
  },
  creditLimit: '300000',
  pendingInstruments: '45000',
};

export const sampleZClosing: ZClosingPrintInput = {
  type: 'Z_CLOSING',
  number: 'Z-2027-000034',
  company: sampleSeller,
  cashbox: 'Caisse 1',
  cashier: 'Nadia K.',
  businessDate: '2027-02-10',
  coversFrom: '2027-02-08',
  closedAt: '2027-02-10T17:42:00Z',
  cash: {
    opening: '20000',
    receipts: '286300',
    stampDuty: '4312.5',
    refunds: '6979.7',
    expenses: '8500',
    supplierPayments: '12000',
    transfers: '-188500',
    other: '500',
    expected: '95132.8',
    counted: '95130',
    difference: '-2.8',
    differenceReason: 'Manque de petite monnaie',
  },
  denominations: [
    { value: '2000', count: 31 },
    { value: '1000', count: 28 },
    { value: '500', count: 9 },
    { value: '200', count: 3 },
    { value: '10', count: 3 },
  ],
  otherModes: [
    { mode: 'CHECK', count: 4, total: '312400' },
    { mode: 'BANK_TRANSFER', count: 1, total: '150000' },
  ],
  sales: {
    documentCount: 27,
    byRate: [
      { tvaRate: '19', baseHt: '512300', tvaAmount: '97337' },
      { tvaRate: '9', baseHt: '88000', tvaAmount: '7920' },
    ],
    totalTtc: '705557',
    avoirsTtc: '6979.7',
  },
  series: [
    { first: 'FAC-2027-000119', last: 'FAC-2027-000143' },
    { first: 'AVO-2027-000002', last: 'AVO-2027-000003' },
  ],
  runningTotal: '18440210.75',
  chainRange: { first: '212', last: '246' },
  proof: proof('246'),
};

export const SAMPLES = {
  facture: sampleFacture,
  'facture-annulee': sampleCancelledFacture,
  'facture-bl-paye': samplePrepaidFacture,
  'facture-recapitulative': sampleFullFacture,
  'facture-longue': sampleLongFacture(64),
  bl: sampleBl,
  avoir: sampleAvoir,
  devis: sampleDevis,
  bc: sampleBc,
  brouillon: sampleDraft,
  'recu-especes': samplePaymentReceipt,
  'recu-cheque': sampleCheckReceipt,
  remboursement: sampleRefund,
  depense: sampleExpense,
  'commande-fournisseur': samplePurchaseOrder,
  'bon-reception': sampleGoodsReceipt,
  chargement: sampleLoading,
  transfert: sampleTransfer,
  releve: sampleStatement,
  'cloture-z': sampleZClosing,
} satisfies Record<string, PrintSnapshotInput>;
