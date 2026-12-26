import type { portal } from '@zaki/contracts';
import type { z } from 'zod';
import { add, multiply, round, sum } from '@zaki/ui/decimal';

/** An invented wholesaler and one of its clients. Every name, number and price is made up. */
type Product = z.input<typeof portal.portalProduct>;
type Packaging = Product['packagings'][number];

let last = 0;
export const id = (): string => {
  last += 1;
  return `00000000-0000-4000-8000-${last.toString(16).padStart(12, '0')}`;
};
const four = (value: string) => add(value, '0');
const withTva = (ht: string, rate: string) =>
  round(multiply(ht, add('1', multiply(rate, '0.01'))), 2);

export const families = (() => {
  const grocery = id();
  return [
    { id: grocery, parentId: null, name: 'Épicerie', nameAr: 'مواد غذائية' },
    { id: id(), parentId: grocery, name: 'Conserves', nameAr: 'مصبرات' },
    { id: id(), parentId: grocery, name: 'Pâtes et couscous', nameAr: 'عجائن وكسكس' },
    { id: id(), parentId: null, name: 'Boissons', nameAr: 'مشروبات' },
    { id: id(), parentId: null, name: 'Biscuits', nameAr: 'بسكويت' },
    { id: id(), parentId: null, name: 'Entretien', nameAr: 'مواد التنظيف' },
  ];
})();
const family = (name: string) => families.find((item) => item.name === name)?.id ?? null;

const pack = (
  label: string,
  labelAr: string,
  factor: string,
  price: string | null,
  tva: string,
  steps: [string, string][] = [],
): Packaging => ({
  id: id(),
  label,
  labelAr,
  factor: four(factor),
  isDefault: false,
  prices: price
    ? [['1', price] as const, ...steps].map(([from, unitHt]) => ({
        from: four(from),
        unitHt: four(unitHt),
        unitTtc: withTva(unitHt, tva),
      }))
    : [],
});

function product(
  sku: string,
  name: string,
  nameAr: string,
  familyName: string,
  tvaRate: string,
  availability: Product['availability'],
  packagings: Packaging[],
  offers: Product['offers'] = [],
): Product {
  return {
    id: id(),
    sku,
    name,
    nameAr,
    familyId: family(familyName),
    tvaRate: four(tvaRate),
    availability,
    packagings: packagings.map((packaging, index) => ({ ...packaging, isDefault: index === 0 })),
    offers,
  };
}

export const products: Product[] = [
  product(
    'TOM-0800',
    'Concentré de tomate 800 g',
    'معجون الطماطم 800 غ',
    'Conserves',
    '19',
    'AVAILABLE',
    [
      pack('Carton de 12', 'كرتون 12', '12', '3180', '19', [['20', '3090']]),
      pack('Boîte', 'علبة', '1', '272', '19'),
    ],
  ),
  product(
    'TOM-0400',
    'Concentré de tomate 400 g',
    'معجون الطماطم 400 غ',
    'Conserves',
    '19',
    'AVAILABLE',
    [pack('Carton de 24', 'كرتون 24', '24', '3260', '19')],
  ),
  product('THO-0160', 'Thon à l’huile 160 g', 'تونة بالزيت 160 غ', 'Conserves', '19', 'LOW', [
    pack('Carton de 48', 'كرتون 48', '48', '11520', '19'),
    pack('Boîte', 'علبة', '1', '245', '19'),
  ]),
  product(
    'COU-1000',
    'Couscous moyen 1 kg',
    'كسكس متوسط 1 كغ',
    'Pâtes et couscous',
    '9',
    'AVAILABLE',
    [
      pack('Carton de 10', 'كرتون 10', '10', '1250', '9', [
        ['10', '1215'],
        ['50', '1180'],
      ]),
    ],
  ),
  product('SPA-0500', 'Spaghetti 500 g', 'سباغيتي 500 غ', 'Pâtes et couscous', '9', 'OUT', [
    pack('Carton de 20', 'كرتون 20', '20', '1140', '9'),
  ]),
  product(
    'JUS-1000',
    'Boisson orange 1 L',
    'مشروب البرتقال 1 ل',
    'Boissons',
    '19',
    'AVAILABLE',
    [
      pack('Fardeau de 6', 'حزمة 6', '6', '690', '19'),
      pack('Palette de 120', 'منصة 120', '120', '13200', '19'),
    ],
    [
      {
        kind: 'FREE_UNITS',
        buy: four('10'),
        buyLabel: 'Fardeau de 6',
        buyLabelAr: 'حزمة 6',
        free: four('1'),
        freeLabel: 'Fardeau de 6',
        freeLabelAr: 'حزمة 6',
        gift: null,
      },
    ],
  ),
  product('EAU-1500', 'Eau minérale 1,5 L', 'ماء معدني 1.5 ل', 'Boissons', '9', 'AVAILABLE', [
    pack('Fardeau de 6', 'حزمة 6', '6', '168', '9'),
  ]),
  product(
    'GAU-0090',
    'Gaufrettes vanille 90 g',
    'غوفريت بالفانيليا 90 غ',
    'Biscuits',
    '19',
    'AVAILABLE',
    [pack('Carton de 24', 'كرتون 24', '24', '1440', '19')],
    [
      {
        kind: 'DISCOUNT',
        buy: four('5'),
        buyLabel: 'Carton de 24',
        buyLabelAr: 'كرتون 24',
        rate: '3.0000',
        amount: null,
      },
    ],
  ),
  product('LES-3000', 'Lessive poudre 3 kg', 'مسحوق الغسيل 3 كغ', 'Entretien', '19', 'AVAILABLE', [
    pack('Carton de 4', 'كرتون 4', '4', '2360', '19'),
  ]),
  product('SAV-0400', 'Savon de ménage 400 g', 'صابون منزلي 400 غ', 'Entretien', '19', 'LOW', [
    pack('Carton de 20', 'كرتون 20', '20', null, '19'),
  ]),
];

export const supplier = {
  name: 'Tell Négoce',
  nameAr: 'تل للتجارة',
  phone: '023 45 10 20',
  hasLogo: false,
  welcome: {
    fr: 'Commandez avant 16 h, nous livrons le lendemain à Blida et Alger.',
    ar: 'اطلب قبل الساعة 16، ونسلّم في الغد في البليدة والجزائر.',
  },
  tenant: 'tell-negoce',
  company: '01',
};
export const client = {
  name: 'EURL Supérette El Yasmine',
  nameAr: 'سوبيرات الياسمين',
  address: 'Cité 200 Logements, Blida',
};
export const MINIMUM_HT = '20000.0000';

interface Line {
  productId: string;
  packagingId: string;
  quantity: string;
}

/** Prices a cart. The real rules are the server's: this follows only steps and "10 + 1". */
export function price(lines: readonly Line[]): z.input<typeof portal.portalQuote> {
  const priced = lines.flatMap((line) => {
    const item = products.find((candidate) => candidate.id === line.productId);
    const packaging = item?.packagings.find((candidate) => candidate.id === line.packagingId);
    if (!item || !packaging) return [];
    const isReached = (from: string) => Number(from) <= Number(line.quantity);
    const step = packaging.prices.findLast(({ from }) => isReached(from)) ?? packaging.prices[0];
    const offer = item.offers[0];
    const isEarned = offer !== undefined && packaging.isDefault && isReached(offer.buy);
    const rate = isEarned && offer.kind === 'DISCOUNT' ? (offer.rate ?? '0') : '0';
    const full = multiply(step?.unitHt ?? '0', line.quantity);
    const lineHt = round(add(full, multiply(full, multiply(rate, '-0.01'))), 2);
    const goods = {
      productId: item.id,
      packagingId: packaging.id,
      name: item.name,
      nameAr: item.nameAr,
      packaging: packaging.label,
      packagingAr: packaging.labelAr,
    };
    return {
      ...goods,
      quantity: four(line.quantity),
      sku: item.sku,
      factor: packaging.factor,
      availability: item.availability,
      problem: step ? null : ('NO_PRICE' as const),
      unitPriceHt: step?.unitHt ?? null,
      discountRate: four(rate),
      lineHt: step ? lineHt : null,
      free:
        isEarned && offer.kind === 'FREE_UNITS'
          ? [{ ...goods, quantity: four(Math.floor(Number(line.quantity) / 10).toString()) }]
          : [],
      tva: round(multiply(lineHt, multiply(item.tvaRate ?? '0', '0.01')), 2),
    };
  });
  const ht = sum(priced.map((line) => line.lineHt ?? '0'));
  const tva = sum(priced.map((line) => line.tva));
  const missing = add(MINIMUM_HT, `-${ht}`);
  return {
    lines: priced.map(({ tva: _tva, ...line }) => line),
    unknown: lines
      .filter((line) => !products.some((item) => item.id === line.productId))
      .map((line) => line.productId),
    totals: { ht, tva, ttc: add(ht, tva), deposits: '0.0000' },
    missingHt: missing.startsWith('-') || Number(missing) === 0 ? null : missing,
    overCredit: Number(ht) > 500_000,
  };
}
