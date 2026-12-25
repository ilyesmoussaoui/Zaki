import { algiersDate } from '@zaki/i18n';
import type { api } from '@zaki/contracts';
import { compare, multiply, round } from '../src/decimal.js';
import { uuid } from './kit.js';

/** Goods, clients and places of the sample company. Every name and number is invented. */

export const TODAY = algiersDate(new Date());
/** A date `days` from today. */
export function day(days: number): string {
  const date = new Date(`${TODAY}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}
export const at = (days: number, time = '10:24'): string => `${day(days)}T${time}:00.000Z`;

export const TVA: Record<string, string> = { TVA19: '19', TVA9: '9', EXO: '0' };

const unitOf = (code: string, nameFr: string, nameAr: string, decimals = false): api.Unit => ({
  id: uuid(),
  code,
  nameFr,
  nameAr,
  dimension: decimals ? 'WEIGHT' : 'COUNT',
  allowsDecimals: decimals,
});
export const PIECE = unitOf('PCE', 'Pièce', 'قطعة');
export const KILO = unitOf('KG', 'Kilogramme', 'كيلوغرام', true);
export const UNITS = [PIECE, KILO];

const family = (code: string, nameFr: string, nameAr: string): api.ProductFamily => ({
  id: uuid(),
  code,
  nameFr,
  nameAr,
  parentId: null,
  minMarginRate: '8.0000',
});
const GROCERY = family('EPI', 'Épicerie', 'بقالة');
const DRINKS = family('BOI', 'Boissons', 'مشروبات');
const CLEANING = family('ENT', 'Entretien', 'تنظيف');
export const FAMILIES = [GROCERY, DRINKS, CLEANING];

export const warehouse = (
  code: string,
  name: string,
  nameAr: string,
  isDefault = false,
): api.Warehouse => ({
  id: uuid(),
  code,
  name,
  nameAr,
  kind: 'DEPOT',
  address: null,
  isDefault,
  isArchived: false,
  canIssue: true,
  canReceive: true,
  version: 1,
});
export const DEPOT_A = warehouse('A', 'Dépôt Oued Smar', 'مستودع وادي السمار', true);
export const DEPOT_B = warehouse('B', 'Dépôt Blida', 'مستودع البليدة');
export const WAREHOUSES = [DEPOT_A, DEPOT_B];

export interface SampleProduct extends api.Product {
  /** For one base unit. */
  pmp: string;
  /** For one unit of the default sales packaging, by tier position. */
  price: string;
  stock: { warehouseId: string; onHand: string; reserved: string }[];
}

type Pack = readonly [api.PackagingLevel, string, string, number];
const CARTON = (count: number): Pack => ['CARTON', 'Carton', 'كرتون', count];
const PACK = (count: number): Pack => ['INNER', 'Fardeau', 'حزمة', count];

let ean = 613000120000;
/** The last digit of an EAN-13 checks the twelve others. */
const nextEan = () => {
  const digits = String((ean += 37));
  const total = [...digits].reduce(
    (sum, digit, index) => sum + Number(digit) * (index % 2 ? 3 : 1),
    0,
  );
  return `${digits}${(10 - (total % 10)) % 10}`;
};

function product(
  sku: string,
  nameFr: string,
  nameAr: string,
  tvaCode: string,
  packs: readonly Pack[],
  price: string,
  pmp: string,
  stock: readonly [number, number],
  { family: owner = GROCERY, unit = PIECE, min = '200' } = {},
): SampleProduct {
  const packagings: api.Packaging[] = [];
  let held = 1;
  for (const [level, fr, ar, count] of [['BASE', unit.nameFr, unit.nameAr, 1] as Pack, ...packs]) {
    held *= count;
    packagings.push({
      id: uuid(),
      level,
      nameFr: fr,
      nameAr: ar,
      containsId: packagings.at(-1)?.id ?? null,
      containsQuantity: String(count),
      baseQuantity: String(held),
      grossWeightKg: null,
      volumeM3: null,
      isSalesDefault: packagings.length === packs.length,
      isPurchaseDefault: packagings.length === packs.length,
      barcodes: [{ code: nextEan(), type: 'EAN13', isPrimary: true }],
    });
  }
  return {
    id: uuid(),
    sku,
    kind: 'GOODS',
    nameFr,
    nameAr,
    status: 'ACTIVE',
    tvaCode,
    tvaRate: TVA[tvaCode] ?? '0',
    unit,
    packagings,
    familyId: owner.id,
    brandId: null,
    shelfLifeDays: owner === CLEANING ? null : 365,
    minMarginRate: null,
    minStock: min,
    maxStock: null,
    hsCode: null,
    originCountry: 'DZ',
    tracksLots: owner !== CLEANING,
    customFields: {},
    version: 1,
    pmp,
    price,
    stock: [
      { warehouseId: DEPOT_A.id, onHand: String(stock[0]), reserved: '0' },
      { warehouseId: DEPOT_B.id, onHand: String(stock[1]), reserved: '0' },
    ],
  };
}

export const PRODUCTS: SampleProduct[] = [
  product(
    'CAF-0250',
    'Café moulu 250 g',
    'قهوة مطحونة 250 غ',
    'TVA19',
    [CARTON(24)],
    '5640',
    '206',
    [4320, 1200],
  ),
  product(
    'TOM-0400',
    'Concentré de tomate 400 g',
    'طماطم مركزة 400 غ',
    'TVA19',
    [CARTON(24)],
    '3260',
    '124.1667',
    [9888, 480],
  ),
  product(
    'TOM-0800',
    'Concentré de tomate 800 g',
    'طماطم مركزة 800 غ',
    'TVA19',
    [CARTON(12)],
    '3180',
    '249.75',
    [2232, 300],
  ),
  product(
    'TOP-0500',
    'Tomates pelées 500 g',
    'طماطم مقشرة 500 غ',
    'TVA19',
    [CARTON(12)],
    '1920',
    '142.5',
    [696, 0],
  ),
  product(
    'JUS-1000',
    'Boisson orange 1 L',
    'مشروب برتقال 1 ل',
    'TVA19',
    [PACK(6)],
    '690',
    '96',
    [5400, 1800],
    { family: DRINKS },
  ),
  product(
    'COU-1000',
    'Couscous moyen 1 kg',
    'كسكسي متوسط 1 كغ',
    'TVA9',
    [CARTON(10)],
    '1250',
    '104',
    [2100, 3300],
  ),
  product(
    'SAV-0400',
    'Savon de ménage 400 g',
    'صابون منزلي 400 غ',
    'TVA19',
    [CARTON(20)],
    '1900',
    '80.5',
    [160, 940],
    { family: CLEANING },
  ),
  product(
    'LES-3000',
    'Lessive poudre 3 kg',
    'مسحوق غسيل 3 كغ',
    'TVA19',
    [CARTON(4)],
    '2360',
    '512',
    [340, 88],
    { family: CLEANING, min: '60' },
  ),
  product(
    'GAU-0090',
    'Gaufrettes vanille 90 g',
    'غوفريت فانيليا 90 غ',
    'TVA19',
    [CARTON(24)],
    '1440',
    '48.2',
    [6480, 960],
  ),
  product(
    'EAU-1500',
    'Eau minérale 1,5 L',
    'ماء معدني 1,5 ل',
    'TVA19',
    [PACK(6), ['PALLET', 'Palette', 'منصة', 84]],
    '14112',
    '22.4',
    [11088, 0],
    { family: DRINKS },
  ),
  product(
    'HUI-5000',
    'Huile de table 5 L',
    'زيت المائدة 5 ل',
    'TVA9',
    [CARTON(4)],
    '2480',
    '580',
    [72, 40],
    { min: '120' },
  ),
  product(
    'SEM-0025',
    'Semoule fine, vrac',
    'سميد رفيع بالوزن',
    'TVA9',
    [['INNER', 'Sac 25 kg', 'كيس 25 كغ', 25]],
    '1000',
    '36.5',
    [1850, 0],
    { unit: KILO },
  ),
];
// Water is sold by the pack; the pallet is there for whoever takes a whole one.
const water = PRODUCTS[9];
if (water) {
  water.price = '168';
  water.packagings.forEach((item, index) => (item.isSalesDefault = index === 1));
}

export const TIERS: api.PriceTier[] = (
  [
    ['SUPER_GROS', 'Super gros', 'جملة كبرى'],
    ['GROS', 'Gros', 'جملة'],
    ['DEMI_GROS', 'Demi-gros', 'نصف جملة'],
    ['DETAIL', 'Détail', 'تجزئة'],
  ] as const
).map(([code, nameFr, nameAr], index) => ({
  id: uuid(),
  code,
  nameFr,
  nameAr,
  position: index + 1,
}));

export type SampleClient = Omit<api.Client, 'exposure'> & {
  balance: string;
  uninvoiced: string;
  checks: string;
};

interface ClientSeed {
  ar: string;
  wilaya: string;
  commune: [string, string];
  address: string;
  limit: string;
  balance: string;
  days?: number;
  uninvoiced?: string;
  checks?: string;
  tier?: number;
  extra?: Partial<api.Client>;
}
let clientCount = 0;
function client(legalName: string, seed: ClientSeed): SampleClient {
  clientCount += 1;
  const serial = String(clientCount).padStart(5, '0');
  return {
    id: uuid(),
    code: `C${serial}`,
    kind: 'COMPANY',
    legalName,
    legalNameAr: seed.ar,
    tradeName: null,
    legalForm: legalName.startsWith('EURL') ? 'EURL' : 'SARL',
    wilayaCode: seed.wilaya,
    communeId: null,
    commune: { nameFr: seed.commune[0], nameAr: seed.commune[1] },
    address: seed.address,
    addressAr: null,
    phone: `0550 12 ${String(10 + clientCount)} ${String(40 + clientCount)}`,
    whatsapp: null,
    email: null,
    notes: null,
    rc: `${seed.wilaya}/00-09${serial.slice(1)}7B14`,
    nif: `00141609${serial}87423`,
    nis: `0014160${serial}521`,
    ai: `${seed.wilaya}4521${serial}`,
    dgiRegistrationNo: null,
    activityLabel: 'Commerce de détail d’alimentation générale',
    verification: { rc: 'VERIFIED', nif: 'VERIFIED' },
    priceTierId: TIERS[(seed.tier ?? 2) - 1]?.id ?? null,
    paymentTermDays: seed.days ?? 30,
    salesRepId: null,
    isSupplier: false,
    isRegular: true,
    isBlocked: false,
    blockedReason: null,
    flaggedForBouncedCheck: false,
    creditLimit: seed.limit,
    creditPolicy: 'INHERIT',
    maxOverdueDays: 60,
    contacts: [],
    customFields: { surface: '120', rayons: ['frais'] },
    warnings: [],
    archivedAt: null,
    version: 1,
    balance: seed.balance,
    uninvoiced: seed.uninvoiced ?? '0',
    checks: seed.checks ?? '0',
    ...seed.extra,
  };
}

export const CLIENTS: SampleClient[] = [
  client('EURL Supérette El Yasmine', {
    ar: 'م.ذ.ش.و سوبيرات الياسمين',
    wilaya: '09',
    commune: ['Blida', 'البليدة'],
    address: 'Cité 200 Logements',
    limit: '2500000',
    balance: '1840000',
    days: 0,
    extra: {
      contacts: [
        {
          id: uuid(),
          fullName: 'Amine Yahiaoui',
          jobTitle: 'Gérant',
          phone: '0550 12 11 41',
          email: null,
          isPrimary: true,
        },
      ],
    },
  }),
  client('SARL Mitidja Distribution', {
    ar: 'ش.ذ.م.م متيجة للتوزيع',
    wilaya: '09',
    commune: ['Boufarik', 'بوفاريك'],
    address: 'Zone d’activité, lot 14',
    limit: '6000000',
    balance: '3412800',
    uninvoiced: '418200',
    checks: '640000',
    tier: 1,
  }),
  client('EURL Alimentation Bab Ezzouar', {
    ar: 'م.ذ.ش.و تغذية باب الزوار',
    wilaya: '16',
    commune: ['Bab Ezzouar', 'باب الزوار'],
    address: 'Cité 5 Juillet, bâtiment 12',
    limit: '900000',
    balance: '861400',
    extra: { verification: { rc: 'VERIFIED', nif: 'STALE' } },
  }),
  client('SARL Marché du Port', {
    ar: 'ش.ذ.م.م سوق الميناء',
    wilaya: '31',
    commune: ['Oran', 'وهران'],
    address: '18, rue de la Marine',
    limit: '1500000',
    balance: '1732000',
    extra: {
      isBlocked: true,
      blockedReason: 'Chèque revenu impayé',
      flaggedForBouncedCheck: true,
    },
  }),
  client('EURL Hidab Gros', {
    ar: 'م.ذ.ش.و هضاب للجملة',
    wilaya: '19',
    commune: ['Sétif', 'سطيف'],
    address: 'Rue des Frères Belkacem',
    limit: '3000000',
    balance: '512300',
    extra: { verification: { rc: 'UNVERIFIED', nif: 'UNVERIFIED' } },
  }),
  client('SARL Cafétéria Les Palmiers', {
    ar: 'ش.ذ.م.م مقهى النخيل',
    wilaya: '30',
    commune: ['Ouargla', 'ورقلة'],
    address: 'Boulevard de l’ALN',
    limit: '400000',
    balance: '0',
    tier: 3,
    extra: {
      nis: null,
      ai: null,
      warnings: [{ field: 'ai', code: 'missing' }],
      isRegular: false,
    },
  }),
  client('EURL Tassili Services', {
    ar: 'م.ذ.ش.و تاسيلي للخدمات',
    wilaya: '35',
    commune: ['Boumerdès', 'بومرداس'],
    address: 'Cité Alliliguia',
    limit: '1200000',
    balance: '-24500',
    checks: '210000',
  }),
];

export const nameOf = (id: string): string =>
  CLIENTS.find((item) => item.id === id)?.legalName ?? '';

const account = (
  code: string,
  name: string,
  nameAr: string,
  kind: api.TreasuryAccount['kind'],
  balance: string,
  extra: Partial<api.TreasuryAccount> = {},
): api.TreasuryAccount => ({
  id: uuid(),
  code,
  name,
  nameAr,
  kind,
  establishmentId: null,
  responsibleId: null,
  bankName: null,
  agency: null,
  rib: null,
  iban: null,
  allowNegative: false,
  archived: false,
  version: 1,
  balance,
  lastClosedOn: kind === 'CASHBOX' ? day(-1) : null,
  overdueClosing: null,
  ...extra,
});
export const CASH = account('CAISSE1', 'Caisse 1', 'الصندوق 1', 'CASHBOX', '412599.4');
export const CASH_BLIDA = account('CAISSE2', 'Caisse Blida', 'صندوق البليدة', 'CASHBOX', '86450', {
  lastClosedOn: day(-3),
  overdueClosing: day(-1),
});
export const BANK = account(
  'BNA',
  'BNA Oued Smar',
  'البنك الوطني، وادي السمار',
  'BANK',
  '3218400.75',
  {
    bankName: 'BNA',
    agency: 'Oued Smar 614',
    rib: '00100614030030012345',
  },
);
export const PORTFOLIO = account(
  'CHEQUES',
  'Chèques en portefeuille',
  'شيكات في الحافظة',
  'CHECK_PORTFOLIO',
  '1284500',
);
export const ACCOUNTS = [CASH, CASH_BLIDA, BANK, PORTFOLIO];

/** The sample scale. The real one comes from the published legal ruleset, through the API. */
export function sampleStamp(amount: string): string {
  if (compare(amount, '300') <= 0) return '0.0000';
  const hundreds = String((BigInt(round(amount, 2).replace('.', '')) + 999_999n) / 1_000_000n);
  const rate = compare(amount, '30000') <= 0 ? '1' : compare(amount, '100000') <= 0 ? '1.5' : '2';
  const duty = multiply(hundreds, rate);
  return compare(duty, '5') < 0 ? '5.0000' : duty;
}
