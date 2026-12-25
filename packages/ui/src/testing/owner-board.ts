import type { AlertFacts, api } from '@zaki/contracts';
import { algiersDate } from '@zaki/i18n';

/** The evening of a sample company, for the office page and the phone. Every name is invented. */

let next = 1;
const id = () => `01940000-0000-7000-9000-${String(next++).padStart(12, '0')}`;

const TODAY = algiersDate(new Date());
const day = (days: number): string => {
  const date = new Date(`${TODAY}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const party = (name: string, nameAr: string) => ({ name, nameAr });

const HAMMA = 'SARL Hamma Distribution';
const alert = (
  severity: api.OwnerAlert['severity'],
  minutesAgo: number,
  { code, data }: AlertFacts,
): api.OwnerAlert => ({
  id: id(),
  code,
  severity,
  at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  data: { ...data },
});
const goods = (name: string, nameAr: string) => ({ productId: id(), name, nameAr });

/** Newest first, over several days. The first four are of today. */
export const SAMPLE_ALERTS: readonly api.OwnerAlert[] = [
  alert('CRITICAL', 12, {
    code: 'BOUNCED_CHECK',
    data: { instrumentId: id(), number: '0048213', partnerName: HAMMA, amount: '620000.0000' },
  }),
  alert('WARNING', 34, {
    code: 'BELOW_COST',
    data: {
      documentId: id(),
      documentType: 'FACTURE',
      number: 'FA-2026-004807',
      partnerName: 'EURL Zaccar Gros',
      count: 1,
      lines: [{ name: 'Lessive 3 kg', nameAr: 'مسحوق غسيل 3 كغ', loss: '18240.0000' }],
      loss: '18240.0000',
      by: 'Samir Haddad',
      approvedBy: 'Nadia Ouali',
    },
  }),
  alert('WARNING', 51, {
    code: 'EXPIRING_LOT',
    data: {
      count: 3,
      days: 30,
      value: '318400.0000',
      lots: [
        {
          lotId: id(),
          name: 'Yaourt à boire',
          nameAr: 'ياغورت للشرب',
          lotNumber: 'L2291',
          expiresOn: day(9),
        },
        {
          lotId: id(),
          name: 'Crème dessert',
          nameAr: 'كريمة حلوى',
          lotNumber: 'C118',
          expiresOn: day(17),
        },
        {
          lotId: id(),
          name: 'Fromage fondu',
          nameAr: 'جبن مذاب',
          lotNumber: 'F0452',
          expiresOn: day(26),
        },
      ],
    },
  }),
  alert('INFO', 52, {
    code: 'LOW_STOCK',
    data: {
      count: 7,
      products: [
        goods('Café moulu 250 g', 'قهوة مطحونة 250 غ'),
        goods('Tomates pelées 500 g', 'طماطم مقشرة 500 غ'),
        goods('Sucre blanc 1 kg', 'سكر أبيض 1 كغ'),
        goods('Huile de table 5 L', 'زيت المائدة 5 ل'),
      ],
    },
  }),
  alert('INFO', 1440 + 5, {
    code: 'DAILY_DIGEST',
    data: {
      date: day(-1),
      ttc: '3614200.0000',
      ht: '3037142.8600',
      invoices: 58,
      margin: '371060.0000',
      marginRate: '12.2200',
      cash: '1108300.0000',
      bank: '6512000.0000',
      checks: '2184000.0000',
      overdue: '13540000.0000',
      alerts: 2,
      notClosed: ['Camion 02'],
    },
  }),
  alert('WARNING', 1440 + 190, {
    code: 'VOIDED_SALE',
    data: {
      documentId: id(),
      documentType: 'AVOIR',
      number: 'AV-2026-000112',
      partnerName: 'Alimentation Nedjma',
      corrects: 'FA-2026-004731',
      ttc: '84320.5000',
      by: 'Yasmine Rezig',
    },
  }),
  alert('CRITICAL', 1440 + 240, {
    code: 'CASH_DIFFERENCE',
    data: {
      accountName: 'Camion 02',
      date: day(-1),
      counted: '241300.0000',
      difference: '-3700.0000',
    },
  }),
  alert('WARNING', 2 * 1440 + 80, {
    code: 'CREDIT_OVERRIDE',
    data: {
      documentId: id(),
      documentType: 'BL',
      number: 'BL-2026-006120',
      partnerName: 'EURL Supérette El Yasmine',
      ttc: '412600.0000',
      approvedBy: 'Nadia Ouali',
    },
  }),
];

const TURNOVER = [
  '0',
  '2408000',
  '3180000',
  '2960000',
  '3420000',
  '3056000',
  '3608000',
  '0',
  '2288000',
  '3324000',
  '3140000',
  '2876000',
  '3614200',
  '3842600',
];

export const sampleBoard = (): api.OwnerBoard => ({
  asOf: new Date().toISOString(),
  date: TODAY,
  sales: {
    ttc: '3842600.0000',
    ht: '3225781.2500',
    invoices: 64,
    avoirs: 1,
    avoirsTtc: '38200.0000',
    deliveredTtc: '516400.0000',
    margin: { amount: '412900.0000', rate: '12.8000', waiting: 0 },
  },
  days: TURNOVER.map((ttc, index) => ({ date: day(index - 13), ttc })),
  collected: { total: '2989500', cash: '1264500', bank: '980000', checks: '745000' },
  holdings: { cash: '1486350', bank: '6840200', checks: '2310000' },
  toPay: {
    total: '4218000',
    count: 6,
    items: [
      ['SPA Agro Est', 'ش.ذ.أ أغرو الشرق', 1, '1860000'],
      ['SARL Moulins du Sahel', 'ش.ذ.م.م مطاحن الساحل', 3, '1124000'],
      ['EURL Emballage Mitidja', 'م.ذ.ش.و تغليف متيجة', 4, '486000'],
      ['SARL Hygia Détergents', 'ش.ذ.م.م هيجيا للمنظفات', 6, '412000'],
      ['SARL Transit Bab Ezzouar', 'ش.ذ.م.م عبور باب الزوار', 6, '336000'],
    ].map(([name, nameAr, days, amount]) => ({
      id: id(),
      supplier: party(String(name), String(nameAr)),
      dueDate: day(Number(days)),
      amount: String(amount),
    })),
  },
  receivables: {
    total: '28460000',
    notDue: '14920000',
    d0to30: '7310000',
    d31to60: '2260000',
    d61to90: '1220000',
    over90: '2750000',
    overdue: '13540000',
    debtors: [
      [HAMMA, 'ش.ذ.م.م الحامة للتوزيع', '16', '1620000', 118],
      ['EURL Zaccar Gros', 'م.ذ.ش.و زكار للجملة', '44', '640000', 97],
      ['Alimentation Nedjma', 'تغذية نجمة', '09', '512400', 74],
      ['SARL Mitidja Distribution', 'ش.ذ.م.م متيجة للتوزيع', '09', '486200', 41],
      ['Supérette Les Oliviers', 'سوبيرات الزيتون', '15', '318900', 36],
      ['Ets Ouarsenis Frères', 'مؤسسة إخوان الونشريس', '38', '204750', 22],
    ].map(([name, nameAr, wilayaCode, overdue, daysLate]) => ({
      clientId: id(),
      ...party(String(name), String(nameAr)),
      wilayaCode: String(wilayaCode),
      overdue: String(overdue),
      daysLate: Number(daysLate),
    })),
  },
  lowStock: {
    count: 7,
    items: [
      ['Tomates pelées 500 g', 'طماطم مقشرة 500 غ', '0', '600', 0],
      ['Café moulu 250 g', 'قهوة مطحونة 250 غ', '480', '2400', 2],
      ['Sucre blanc 1 kg', 'سكر أبيض 1 كغ', '1200', '4000', 3],
      ['Huile de table 5 L', 'زيت المائدة 5 ل', '312', '800', 6],
      ['Semoule fine 25 kg', 'سميد رقيق 25 كغ', '84', '120', 11],
      ['Bougies parfumées', 'شموع معطرة', '18', '40', null],
    ].map(([name, nameAr, onHand, minimum, daysLeft]) => ({
      productId: id(),
      ...party(String(name), String(nameAr)),
      unit: 'PCE',
      onHand: String(onHand),
      minimum: String(minimum),
      daysLeft: daysLeft === null ? null : Number(daysLeft),
    })),
  },
  lots: {
    expired: { count: 1, value: '22800' },
    d30: { count: 3, value: '318400' },
    d60: { count: 5, value: '742000' },
    d90: { count: 9, value: '1106500' },
  },
  closings: [
    {
      accountId: id(),
      ...party('Caisse 1', 'الصندوق 1'),
      isVan: false,
      state: 'OPEN',
      difference: null,
      since: TODAY,
    },
    {
      accountId: id(),
      ...party('Camion 01', 'الشاحنة 01'),
      isVan: true,
      state: 'CLOSED',
      difference: '0',
      since: null,
    },
    {
      accountId: id(),
      ...party('Camion 02', 'الشاحنة 02'),
      isVan: true,
      state: 'CLOSED',
      difference: '-1200',
      since: null,
    },
    {
      accountId: id(),
      ...party('Caisse Blida', 'صندوق البليدة'),
      isVan: false,
      state: 'LATE',
      difference: null,
      since: day(-2),
    },
  ],
  alerts: SAMPLE_ALERTS.slice(0, 4),
});
