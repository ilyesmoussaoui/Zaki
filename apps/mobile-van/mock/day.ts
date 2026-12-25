import type {
  LoadLine,
  SectionUpdate,
  Tariff,
  TourClient,
  TourProduct,
  TourSections,
} from '@zaki/contracts';
import { chainGenesis, D, sha256Hex } from '@zaki/fiscal-engine';
import { makeSnapshot } from '@zaki/ui/testing';

/** An invented day for design work and tests. Real data comes from the office. */

export const uid = (area: number, n: number): string =>
  `0194${area.toString().padStart(4, '0')}-0000-7000-8000-${n.toString().padStart(12, '0')}`;

export const TENANT = '01940000-0000-7000-8000-000000000001';
export const NODE = uid(9, 3);

interface Item {
  readonly sku: string;
  readonly fr: string;
  readonly ar: string;
  readonly base: readonly [string, string];
  readonly pack: readonly [string, string, number];
  readonly price: string;
  readonly tva: 'TVA19' | 'TVA9';
  readonly loaded: number;
  readonly lot?: readonly [string, string];
  readonly ean: string;
}

const ITEMS: readonly Item[] = [
  {
    sku: 'BOI-ORG-100',
    fr: 'Boisson orange 1 L',
    ar: 'مشروب البرتقال 1 ل',
    base: ['Bouteille', 'قارورة'],
    pack: ['Fardeau × 6', 'رزمة × 6', 6],
    price: '705',
    tva: 'TVA19',
    loaded: 60,
    ean: '6130000000101',
  },
  {
    sku: 'EAU-MIN-150',
    fr: 'Eau minérale 1,5 L',
    ar: 'ماء معدني 1.5 ل',
    base: ['Bouteille', 'قارورة'],
    pack: ['Fardeau × 6', 'رزمة × 6', 6],
    price: '172',
    tva: 'TVA19',
    loaded: 120,
    ean: '6130000000118',
  },
  {
    sku: 'CAF-MOU-250',
    fr: 'Café moulu 250 g',
    ar: 'قهوة مطحونة 250 غ',
    base: ['Paquet', 'علبة'],
    pack: ['Carton × 24', 'كرتون × 24', 24],
    price: '5760',
    tva: 'TVA19',
    loaded: 12,
    lot: ['C2611', '2027-11-30'],
    ean: '6130000000125',
  },
  {
    sku: 'HUI-TOU-500',
    fr: 'Huile de table 5 L',
    ar: 'زيت المائدة 5 ل',
    base: ['Bidon', 'صفيحة'],
    pack: ['Carton × 4', 'كرتون × 4', 4],
    price: '2480',
    tva: 'TVA19',
    loaded: 40,
    lot: ['H1190', '2028-01-15'],
    ean: '6130000000132',
  },
  {
    sku: 'LAI-UHT-100',
    fr: 'Lait UHT 1 L',
    ar: 'حليب معقم 1 ل',
    base: ['Brique', 'علبة'],
    pack: ['Carton × 12', 'كرتون × 12', 12],
    price: '1380',
    tva: 'TVA9',
    loaded: 48,
    lot: ['L0702', '2027-04-20'],
    ean: '6130000000149',
  },
  {
    sku: 'BIS-CHO-030',
    fr: 'Biscuit chocolat 30 g',
    ar: 'بسكويت شوكولاطة 30 غ',
    base: ['Pièce', 'قطعة'],
    pack: ['Boîte × 24', 'علبة × 24', 24],
    price: '432',
    tva: 'TVA19',
    loaded: 80,
    lot: ['B4410', '2027-08-31'],
    ean: '6130000000156',
  },
  {
    sku: 'TOM-CON-400',
    fr: 'Concentré de tomate 400 g',
    ar: 'مركز الطماطم 400 غ',
    base: ['Boîte', 'علبة'],
    pack: ['Carton × 12', 'كرتون × 12', 12],
    price: '2040',
    tva: 'TVA9',
    loaded: 30,
    lot: ['T0915', '2028-09-15'],
    ean: '6130000000163',
  },
  {
    sku: 'SUC-CRI-100',
    fr: 'Sucre cristallisé 1 kg',
    ar: 'سكر 1 كغ',
    base: ['Paquet', 'كيس'],
    pack: ['Fardeau × 10', 'رزمة × 10', 10],
    price: '950',
    tva: 'TVA9',
    loaded: 50,
    ean: '6130000000170',
  },
];

const products: TourProduct[] = ITEMS.map((item, i) => ({
  id: uid(1, i + 1),
  sku: item.sku,
  nameFr: item.fr,
  nameAr: item.ar,
  tvaCode: item.tva,
  allowsDecimals: false,
  salesPackagingId: uid(2, i * 2 + 2),
  packagings: [
    {
      id: uid(2, i * 2 + 1),
      labelFr: item.base[0],
      labelAr: item.base[1],
      factor: '1.00000000',
      isBase: true,
      barcodes: [item.ean],
    },
    {
      id: uid(2, i * 2 + 2),
      labelFr: item.pack[0],
      labelAr: item.pack[1],
      factor: `${item.pack[2]}.00000000`,
      isBase: false,
      barcodes: [`1${item.ean}`],
    },
  ],
}));

const tariff: Tariff = {
  id: 'gros',
  products: products.map((p, i) => ({
    productId: p.id,
    prices: p.packagings.flatMap((k) => {
      // Ten cartons or more: 2 % off.
      const steps = k.isBase ? ['1.0000'] : ['1.0000', '10.0000'];
      const unitPriceHt = D(ITEMS[i]?.price ?? '0')
        .times(k.factor)
        .div(p.packagings.find((x) => x.id === p.salesPackagingId)?.factor ?? '1')
        .toDecimalPlaces(2)
        .toFixed(4);
      return steps.map((minQuantity, step) => ({
        id: uid(5, i * 4 + (k.isBase ? 3 : step + 1)),
        packagingId: k.id,
        minQuantity,
        unitPriceHt,
        discountRate: step === 0 ? '0.0000' : '2.0000',
      }));
    }),
    offers:
      p.sku === 'BIS-CHO-030'
        ? [
            {
              promotionId: uid(6, 1),
              kind: 'FREE_UNITS',
              countedPackagingId: p.salesPackagingId,
              buyQuantity: '10.0000',
              isRepeatable: true,
              discountValue: null,
              free: { productId: p.id, packagingId: p.salesPackagingId, quantity: '1.0000' },
            },
          ]
        : [],
  })),
};

const identity = {
  tradeName: null,
  legalForm: null,
  activity: 'Alimentation générale',
  shareCapital: null,
  nis: '197816010012345',
  ai: '16010012345',
};
const CLIENTS: readonly (Pick<
  TourClient,
  'code' | 'legalName' | 'legalNameAr' | 'address' | 'phone'
> &
  Partial<TourClient>)[] = [
  {
    code: 'C-0104',
    legalName: 'Supérette Les Oliviers',
    legalNameAr: 'سوبيرات الزيتون',
    address: 'Cité 200 logements, Bab Ezzouar',
    phone: '0550 12 34 56',
  },
  {
    code: 'C-0118',
    legalName: 'Alimentation El Baraka',
    legalNameAr: 'مواد غذائية البركة',
    address: '12, rue des Frères Aissou, Bab Ezzouar',
    phone: '0661 20 11 47',
    owed: '46200.0000',
    creditLimit: '150000.0000',
    openItems: [
      {
        entryId: uid(7, 1),
        documentId: uid(8, 1),
        reference: 'FAC-2026-001902',
        date: '2026-11-30',
        dueDate: '2026-12-30',
        amount: '31200.0000',
        remaining: '31200.0000',
      },
      {
        entryId: uid(7, 2),
        documentId: uid(8, 2),
        reference: 'FAC-2026-002044',
        date: '2026-12-18',
        dueDate: '2027-01-17',
        amount: '15000.0000',
        remaining: '15000.0000',
      },
    ],
  },
  {
    code: 'C-0121',
    legalName: 'Café du Stade',
    legalNameAr: 'مقهى الملعب',
    address: 'Avenue de l’ALN, Dar El Beïda',
    phone: null,
    owed: '8400.0000',
    openItems: [
      {
        entryId: uid(7, 3),
        documentId: uid(8, 3),
        reference: 'FAC-2026-002101',
        date: '2026-12-22',
        dueDate: '2026-12-22',
        amount: '8400.0000',
        remaining: '8400.0000',
      },
    ],
  },
  {
    code: 'C-0133',
    legalName: 'Épicerie Nour',
    legalNameAr: 'بقالة نور',
    address: '4, rue Boualem Khalfi, Dar El Beïda',
    phone: '0770 88 02 15',
    owed: '98500.0000',
    creditLimit: '100000.0000',
    blocksOnCreditLimit: true,
    note: 'Plafond presque atteint : encaisser avant de livrer.',
    openItems: [
      {
        entryId: uid(7, 4),
        documentId: uid(8, 4),
        reference: 'FAC-2026-001733',
        date: '2026-11-12',
        dueDate: '2026-12-12',
        amount: '98500.0000',
        remaining: '98500.0000',
      },
    ],
  },
  {
    code: 'C-0140',
    legalName: 'Mini-marché Atlas',
    legalNameAr: 'ميني ماركت الأطلس',
    address: 'Lotissement Boushaki, Bab Ezzouar',
    phone: '0555 41 90 03',
  },
  {
    code: 'C-0156',
    legalName: 'Supérette Es-Salam',
    legalNameAr: 'سوبيرات السلام',
    address: 'Cité 5 Juillet, Bab Ezzouar',
    phone: '0662 77 31 90',
    isBlocked: true,
    owed: '212000.0000',
    openItems: [
      {
        entryId: uid(7, 5),
        documentId: uid(8, 5),
        reference: 'FAC-2026-001201',
        date: '2026-08-02',
        dueDate: '2026-09-01',
        amount: '212000.0000',
        remaining: '212000.0000',
      },
    ],
  },
  {
    code: 'C-0162',
    legalName: 'Pâtisserie Yasmine',
    legalNameAr: 'حلويات ياسمين',
    address: 'Rue de Tripoli, Hussein Dey',
    phone: '0540 36 12 08',
  },
  {
    code: 'C-0170',
    legalName: 'Alimentation Benali',
    legalNameAr: 'مواد غذائية بن علي',
    address: '31, rue Mohamed Belouizdad, Alger',
    phone: null,
  },
  {
    code: 'C-0208',
    legalName: 'Superette Hydra',
    legalNameAr: 'سوبيرات حيدرة',
    address: 'Chemin Sidi Yahia, Hydra',
    phone: '0560 14 70 22',
    position: null,
  },
];

const clients: TourClient[] = CLIENTS.map((c, i) => ({
  id: uid(3, i + 1),
  ...identity,
  rc: `16/01-0${(123456 + i * 7).toString()} A 18`,
  nif: `1978160100${(12340 + i).toString()}`,
  addressAr: null,
  kind: 'COMPANY',
  isRegular: true,
  isBlocked: false,
  flaggedForBouncedCheck: false,
  tariffId: 'gros',
  priceTierId: null,
  paymentTermDays: 30,
  creditLimit: null,
  blocksOnCreditLimit: false,
  owed: '0.0000',
  pendingInstruments: '0.0000',
  openItems: [],
  position: i + 1,
  note: null,
  ...c,
}));

const rate = (code: string, value: string) => ({
  code,
  rate: value,
  isExempt: false,
  legalMentionFr: null,
  legalMentionAr: null,
});
const parameter = (key: string, valueNumeric: string | null, valueText: string | null = null) => ({
  key,
  valueNumeric,
  valueText,
  legalReference: null,
  confidence: 'A' as const,
});

export function sampleDay({ date = '2027-01-04' }: { readonly date?: string } = {}): TourSections {
  const chainId = uid(9, 4);
  const dossierId = uid(8, 1);
  const load: LoadLine[] = ITEMS.map((item, i) => ({
    productId: uid(1, i + 1),
    packagingId: uid(2, i * 2 + 2),
    packagingQuantity: `${item.loaded}.0000`,
    quantity: `${item.loaded * item.pack[2]}.0000`,
    lotId: item.lot ? uid(1, 100 + i) : null,
    lotNumber: item.lot?.[0] ?? null,
    expiryDate: item.lot?.[1] ?? null,
  }));
  const year = Number(date.slice(0, 4));
  const series = (
    documentType: 'BL' | 'FACTURE' | 'PAYMENT_RECEIPT' | 'PAYMENT_OUT' | 'STOCK_OPERATION',
    prefix: string,
    n: number,
    lastValue: string,
  ) => ({
    id: uid(9, 10 + n),
    documentType,
    prefix,
    seriesCode: 'V03',
    fiscalYear: year,
    padding: 6,
    lastValue,
    lastIssueDate: null,
  });
  return {
    company: {
      id: dossierId,
      legalName: 'SARL Tell Négoce',
      legalNameAr: 'ش.ذ.م.م تل للتجارة',
      tradeName: null,
      legalForm: 'SARL',
      activity: 'Commerce de gros alimentaire',
      shareCapital: '5000000.0000',
      rc: '16/00-0000123 B 19',
      nif: '000016000012345',
      nis: '000016010001234',
      ai: '16000000123',
      address: 'Zone d’activité, lot 14, Oued Smar, Alger',
      addressAr: 'منطقة النشاط، القطعة 14، وادي السمار، الجزائر',
      phone: '023 00 00 00',
      blAuthorization: { number: '118/DCW16/2026', date: '2026-06-02' },
      vanIssueMode: 'BL_THEN_FACTURE',
    },
    device: {
      nodeId: NODE,
      code: 'V03',
      chain: {
        chainId,
        sequenceNo: '0',
        recordHash: chainGenesis({ tenantId: TENANT, dossierId, nodeId: NODE, chainId }),
      },
      series: [
        series('BL', 'BL', 1, '0'),
        series('FACTURE', 'FAC', 2, '0'),
        series('PAYMENT_RECEIPT', 'REC', 3, '0'),
        series('STOCK_OPERATION', 'MS', 4, '0'),
        series('PAYMENT_OUT', 'DEC', 5, '0'),
      ],
    },
    features: {
      ...makeSnapshot({
        modules: ['wholesale_core', 'multi_warehouse', 'batch_fefo', 'cash_van_dsd'],
        flags: ['enable_van_gps_tracking', 'enable_check_portfolio', 'block_expired_batches'],
      }),
      tenantId: TENANT,
    },
    rulesets: [
      {
        id: uid(8, 9),
        code: 'DZ-2027',
        version: 1,
        legalReference: 'Données d’exemple',
        effectiveFrom: '2026-01-01',
        effectiveTo: null,
        contentSha256: sha256Hex('sample'),
        tvaRates: [rate('TVA19', '19.0000'), rate('TVA9', '9.0000')],
        stampBrackets: [
          { lowerExclusive: '300.0000', upperInclusive: '30000.0000', dutyPerTranche: '1.0000' },
          { lowerExclusive: '30000.0000', upperInclusive: '100000.0000', dutyPerTranche: '1.5000' },
          { lowerExclusive: '100000.0000', upperInclusive: null, dutyPerTranche: '2.0000' },
        ],
        irgBrackets: [],
        contributionRates: [],
        g50Lines: [],
        paymentModes: [
          { mode: 'CASH', isStampable: true, requiresReference: false },
          { mode: 'CHECK', isStampable: false, requiresReference: true },
        ],
        parameters: [
          parameter('stamp_exempt_up_to', '300.0000'),
          parameter('stamp_tranche_size', '100.0000'),
          parameter('stamp_minimum', '5.0000'),
          parameter('stamp_maximum', null),
          parameter('stamp_method', null, 'WHOLE_AMOUNT'),
        ],
      },
    ],
    products,
    tariffs: [tariff],
    clients,
    expenseCategories: [
      { id: uid(8, 21), nameFr: 'Carburant', nameAr: 'وقود' },
      { id: uid(8, 22), nameFr: 'Péage et stationnement', nameAr: 'رسوم الطريق والركن' },
      { id: uid(8, 23), nameFr: 'Réparation', nameAr: 'تصليح' },
    ],
    tour: {
      id: uid(8, 30),
      number: 'TRN-2027-000014',
      status: 'LOADED',
      tourDate: date,
      mustSyncBy: new Date(Date.parse(`${date}T00:00:00Z`) + 3 * 86_400_000).toISOString(),
      route: { id: uid(8, 31), name: 'Alger Est' },
      driver: {
        id: uid(8, 32),
        userId: uid(8, 33),
        fullName: 'Karim Haddad',
        idNumber: '109870654',
      },
      vehicle: { id: uid(8, 34), plate: '01234 116 16', label: 'Fourgon 3' },
      warehouse: { id: uid(8, 35), code: 'VAN03', name: 'Dépôt Oued Smar' },
      cashbox: {
        id: uid(8, 36),
        code: 'CAISSE-V03',
        openingBalance: '5000.0000',
        lastZNumber: '0',
        lastClosedOn: null,
        cumulativeSalesTtc: '0.0000',
      },
      checkPortfolio: { id: uid(8, 37), code: 'PORTEFEUILLE' },
      loadingSlip: { transferId: uid(8, 38), number: 'BT-2027-000012', date },
      load,
    },
  };
}

export const asUpdates = (day: TourSections): SectionUpdate[] =>
  Object.entries(day).map(
    ([name, data]) => ({ name, data, hash: sha256Hex(JSON.stringify(data)) }) as SectionUpdate,
  );
