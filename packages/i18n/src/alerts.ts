import type { AlertFacts } from '@zaki/contracts';
import { formatAmount, formatDate, formatLongDate, formatQuantity } from './format.js';
import type { Locale } from './locale.js';
import { createTranslator, type Catalogs } from './translate.js';

const fr = {
  'money.da': '{amount} DA',
  'doc.BL': 'Bon de livraison {number}',
  'doc.FACTURE': 'Facture {number}',
  'doc.AVOIR': 'Avoir {number}',
  'and.more': { one: 'et {count} autre', other: 'et {count} autres' },
  by: 'Par {name}',

  'VOIDED_SALE.title': 'Vente annulée',
  'VOIDED_SALE.invoice': 'Facture {number} de {partner}, {amount}',
  'VOIDED_SALE.partner': '{partner}, {amount}',
  'VOIDED_SALE.avoir': 'Avoir {number}',

  'BELOW_COST.title': 'Vente sous le prix de revient',
  'BELOW_COST.document': '{document}, {partner}',
  'BELOW_COST.loss': 'Perte de {amount} HT sur {goods}',
  'BELOW_COST.approved': 'Autorisée par {name}',

  'CREDIT_OVERRIDE.title': 'Plafond de crédit dépassé',
  'CREDIT_OVERRIDE.document': '{document} de {partner}, {amount}',
  'CREDIT_OVERRIDE.approved': 'Autorisé par {name}',

  'BOUNCED_CHECK.title': 'Chèque impayé',
  'BOUNCED_CHECK.check': 'Chèque {number} de {partner}, {amount}',

  'CASH_DIFFERENCE.missing': 'Il manque {amount} en caisse',
  'CASH_DIFFERENCE.extra': '{amount} de trop en caisse',
  'CASH_DIFFERENCE.account': '{account}, clôture du {date}',
  'CASH_DIFFERENCE.counted': 'Compté : {amount}',

  'LOW_STOCK.title': {
    one: '{count} produit sous son minimum',
    other: '{count} produits sous leur minimum',
  },

  'EXPIRING_LOT.title': {
    one: '{count} lot à écouler avant {days} jours',
    other: '{count} lots à écouler avant {days} jours',
  },
  'EXPIRING_LOT.value': 'Valeur en stock : {amount}',
  'EXPIRING_LOT.lot': '{name}, lot {lot}, {date}',

  'INTEGRITY.title': 'Un enregistrement scellé a été modifié',
  'INTEGRITY.findings': {
    one: 'La vérification a trouvé {count} anomalie. Appelez votre fournisseur Zaki.',
    other: 'La vérification a trouvé {count} anomalies. Appelez votre fournisseur Zaki.',
  },

  'DAILY_DIGEST.title': 'Résumé du {date}',
  'DAILY_DIGEST.sales': {
    one: "Chiffre d'affaires : {amount} TTC, {count} facture",
    other: "Chiffre d'affaires : {amount} TTC, {count} factures",
  },
  'DAILY_DIGEST.margin': 'Marge brute : {amount}',
  'DAILY_DIGEST.marginRate': 'Marge brute : {amount}, soit {rate} %',
  'DAILY_DIGEST.cash': 'En caisse : {amount}',
  'DAILY_DIGEST.bank': 'En banque : {amount}',
  'DAILY_DIGEST.checks': 'Chèques en portefeuille : {amount}',
  'DAILY_DIGEST.overdue': 'Retards des clients : {amount}',
  'DAILY_DIGEST.alerts': { one: '{count} alerte ce jour', other: '{count} alertes ce jour' },
  'DAILY_DIGEST.notClosed': 'À clôturer : {names}',

  'test.title': "Message d'essai",
  'test.line': 'Vos alertes et le résumé du soir arriveront ici.',
  'linked.title': "C'est fait",
  'badLink.title': "Ce lien n'est plus valable",
  'badLink.line': 'Demandez-en un nouveau dans Zaki, page Alertes.',
} as const;

const catalogs: Catalogs<typeof fr> = {
  fr,
  ar: {
    'money.da': '{amount} د.ج',
    'doc.BL': 'وصل التسليم {number}',
    'doc.FACTURE': 'الفاتورة {number}',
    'doc.AVOIR': 'الإشعار الدائن {number}',
    'and.more': {
      one: 'وواحد آخر',
      two: 'واثنان آخران',
      few: 'و{count} أخرى',
      many: 'و{count} أخرى',
      other: 'و{count} أخرى',
    },
    by: 'بواسطة {name}',

    'VOIDED_SALE.title': 'إلغاء بيع',
    'VOIDED_SALE.invoice': 'الفاتورة {number} للزبون {partner}، {amount}',
    'VOIDED_SALE.partner': '{partner}، {amount}',
    'VOIDED_SALE.avoir': 'الإشعار الدائن {number}',

    'BELOW_COST.title': 'بيع بأقل من سعر التكلفة',
    'BELOW_COST.document': '{document}، {partner}',
    'BELOW_COST.loss': 'خسارة {amount} دون رسوم على {goods}',
    'BELOW_COST.approved': 'بترخيص من {name}',

    'CREDIT_OVERRIDE.title': 'تجاوز سقف الدين',
    'CREDIT_OVERRIDE.document': '{document} للزبون {partner}، {amount}',
    'CREDIT_OVERRIDE.approved': 'بترخيص من {name}',

    'BOUNCED_CHECK.title': 'صك غير مدفوع',
    'BOUNCED_CHECK.check': 'الصك {number} من {partner}، {amount}',

    'CASH_DIFFERENCE.missing': 'ينقص {amount} في الصندوق',
    'CASH_DIFFERENCE.extra': 'زيادة {amount} في الصندوق',
    'CASH_DIFFERENCE.account': '{account}، إقفال يوم {date}',
    'CASH_DIFFERENCE.counted': 'المبلغ المعدود: {amount}',

    'LOW_STOCK.title': {
      zero: 'لا منتجات تحت الحد الأدنى',
      one: 'منتج واحد تحت حده الأدنى',
      two: 'منتجان تحت الحد الأدنى',
      few: '{count} منتجات تحت الحد الأدنى',
      many: '{count} منتجا تحت الحد الأدنى',
      other: '{count} منتج تحت الحد الأدنى',
    },

    'EXPIRING_LOT.title': {
      zero: 'لا حصص تنتهي قبل {days} يوما',
      one: 'حصة واحدة يجب بيعها قبل {days} يوما',
      two: 'حصتان يجب بيعهما قبل {days} يوما',
      few: '{count} حصص يجب بيعها قبل {days} يوما',
      many: '{count} حصة يجب بيعها قبل {days} يوما',
      other: '{count} حصة يجب بيعها قبل {days} يوما',
    },
    'EXPIRING_LOT.value': 'القيمة في المخزون: {amount}',
    'EXPIRING_LOT.lot': '{name}، الحصة {lot}، {date}',

    'INTEGRITY.title': 'تم تغيير تسجيل مختوم',
    'INTEGRITY.findings': {
      one: 'وجد الفحص خللا واحدا. اتصلوا بمورد زكي.',
      two: 'وجد الفحص خللين. اتصلوا بمورد زكي.',
      few: 'وجد الفحص {count} حالات خلل. اتصلوا بمورد زكي.',
      many: 'وجد الفحص {count} حالة خلل. اتصلوا بمورد زكي.',
      other: 'وجد الفحص {count} حالة خلل. اتصلوا بمورد زكي.',
    },

    'DAILY_DIGEST.title': 'ملخص {date}',
    'DAILY_DIGEST.sales': {
      zero: 'رقم الأعمال: {amount} بكل الرسوم، دون فواتير',
      one: 'رقم الأعمال: {amount} بكل الرسوم، فاتورة واحدة',
      two: 'رقم الأعمال: {amount} بكل الرسوم، فاتورتان',
      few: 'رقم الأعمال: {amount} بكل الرسوم، {count} فواتير',
      many: 'رقم الأعمال: {amount} بكل الرسوم، {count} فاتورة',
      other: 'رقم الأعمال: {amount} بكل الرسوم، {count} فاتورة',
    },
    'DAILY_DIGEST.margin': 'الهامش الإجمالي: {amount}',
    'DAILY_DIGEST.marginRate': 'الهامش الإجمالي: {amount}، أي {rate} %',
    'DAILY_DIGEST.cash': 'في الصندوق: {amount}',
    'DAILY_DIGEST.bank': 'في البنك: {amount}',
    'DAILY_DIGEST.checks': 'الصكوك في الحافظة: {amount}',
    'DAILY_DIGEST.overdue': 'متأخرات الزبائن: {amount}',
    'DAILY_DIGEST.alerts': {
      zero: 'لا تنبيهات اليوم',
      one: 'تنبيه واحد اليوم',
      two: 'تنبيهان اليوم',
      few: '{count} تنبيهات اليوم',
      many: '{count} تنبيها اليوم',
      other: '{count} تنبيه اليوم',
    },
    'DAILY_DIGEST.notClosed': 'في انتظار الإقفال: {names}',

    'test.title': 'رسالة تجريبية',
    'test.line': 'ستصلكم التنبيهات وملخص المساء هنا.',
    'linked.title': 'تم الربط',
    'badLink.title': 'لم يعد هذا الرابط صالحا',
    'badLink.line': 'اطلبوا رابطا جديدا من صفحة التنبيهات في زكي.',
  },
};

export interface AlertText {
  readonly title: string;
  readonly lines: readonly string[];
}

/** Messages about the channel itself. */
type Notice = 'TEST' | 'LINKED' | 'BAD_LINK';

/** Names shown before "and 7 others". */
const SHOWN = 5;

/** An alert in words. The screens, Telegram and WhatsApp all say it the same way. */
export function alertText(alert: AlertFacts | Notice, locale: Locale): AlertText {
  const t = createTranslator(catalogs, locale);
  const da = (amount: string) => t('money.da', { amount: formatAmount(amount) });
  const name = (goods: { readonly name: string; readonly nameAr: string | null }) =>
    (locale === 'ar' && goods.nameAr) || goods.name;
  const comma = locale === 'ar' ? '، ' : ', ';
  const more = (count: number) => (count > SHOWN ? [t('and.more', { count: count - SHOWN })] : []);

  switch (alert) {
    case 'TEST':
      return { title: t('test.title'), lines: [t('test.line')] };
    case 'LINKED':
      return { title: t('linked.title'), lines: [t('test.line')] };
    case 'BAD_LINK':
      return { title: t('badLink.title'), lines: [t('badLink.line')] };
  }
  switch (alert.code) {
    case 'VOIDED_SALE': {
      const { corrects, partnerName: partner, ttc, number, by } = alert.data;
      const amount = da(ttc);
      return {
        title: t('VOIDED_SALE.title'),
        lines: [
          corrects === null
            ? t('VOIDED_SALE.partner', { partner, amount })
            : t('VOIDED_SALE.invoice', { number: corrects, partner, amount }),
          t('VOIDED_SALE.avoir', { number }),
          ...(by === null ? [] : [t('by', { name: by })]),
        ],
      };
    }
    case 'BELOW_COST': {
      const { documentType, number, partnerName, count, lines, loss, by, approvedBy } = alert.data;
      const goods = [...lines.slice(0, 2).map(name), ...(count > 2 ? ['…'] : [])].join(comma);
      return {
        title: t('BELOW_COST.title'),
        lines: [
          t('BELOW_COST.document', {
            document: t(`doc.${documentType}`, { number }),
            partner: partnerName,
          }),
          t('BELOW_COST.loss', { amount: da(loss), goods }),
          ...(by === null ? [] : [t('by', { name: by })]),
          ...(approvedBy === null ? [] : [t('BELOW_COST.approved', { name: approvedBy })]),
        ],
      };
    }
    case 'CREDIT_OVERRIDE': {
      const { documentType, number, partnerName, ttc, approvedBy } = alert.data;
      return {
        title: t('CREDIT_OVERRIDE.title'),
        lines: [
          t('CREDIT_OVERRIDE.document', {
            document: t(`doc.${documentType}`, { number }),
            partner: partnerName,
            amount: da(ttc),
          }),
          t('CREDIT_OVERRIDE.approved', { name: approvedBy }),
        ],
      };
    }
    case 'BOUNCED_CHECK': {
      const { number, partnerName: partner, amount } = alert.data;
      return {
        title: t('BOUNCED_CHECK.title'),
        lines: [t('BOUNCED_CHECK.check', { number, partner, amount: da(amount) })],
      };
    }
    case 'CASH_DIFFERENCE': {
      const { accountName: account, date, counted, difference } = alert.data;
      const missing = difference.startsWith('-');
      return {
        title: t(missing ? 'CASH_DIFFERENCE.missing' : 'CASH_DIFFERENCE.extra', {
          amount: da(difference.replace('-', '')),
        }),
        lines: [
          t('CASH_DIFFERENCE.account', { account, date: formatDate(date) }),
          t('CASH_DIFFERENCE.counted', { amount: da(counted) }),
        ],
      };
    }
    case 'LOW_STOCK': {
      const { count, products } = alert.data;
      return {
        title: t('LOW_STOCK.title', { count }),
        lines: [...products.slice(0, SHOWN).map(name), ...more(count)],
      };
    }
    case 'EXPIRING_LOT': {
      const { count, days, value, lots } = alert.data;
      return {
        title: t('EXPIRING_LOT.title', { count, days }),
        lines: [
          ...lots.slice(0, SHOWN).map((lot) =>
            t('EXPIRING_LOT.lot', {
              name: name(lot),
              lot: lot.lotNumber,
              date: formatDate(lot.expiresOn),
            }),
          ),
          ...more(count),
          ...(value === null ? [] : [t('EXPIRING_LOT.value', { amount: da(value) })]),
        ],
      };
    }
    case 'INTEGRITY':
      return {
        title: t('INTEGRITY.title'),
        lines: [t('INTEGRITY.findings', { count: alert.data.findings })],
      };
    case 'DAILY_DIGEST': {
      const d = alert.data;
      const margin = d.margin === null ? null : da(d.margin);
      return {
        title: t('DAILY_DIGEST.title', { date: formatLongDate(d.date, locale) }),
        lines: [
          t('DAILY_DIGEST.sales', { amount: da(d.ttc), count: d.invoices }),
          ...(margin === null
            ? []
            : [
                d.marginRate === null
                  ? t('DAILY_DIGEST.margin', { amount: margin })
                  : t('DAILY_DIGEST.marginRate', {
                      amount: margin,
                      rate: formatQuantity(d.marginRate),
                    }),
              ]),
          t('DAILY_DIGEST.cash', { amount: da(d.cash) }),
          t('DAILY_DIGEST.bank', { amount: da(d.bank) }),
          ...(/[1-9]/.test(d.checks) ? [t('DAILY_DIGEST.checks', { amount: da(d.checks) })] : []),
          t('DAILY_DIGEST.overdue', { amount: da(d.overdue) }),
          ...(d.alerts > 0 ? [t('DAILY_DIGEST.alerts', { count: d.alerts })] : []),
          ...(d.notClosed.length > 0
            ? [t('DAILY_DIGEST.notClosed', { names: d.notClosed.join(comma) })]
            : []),
        ],
      };
    }
  }
}
