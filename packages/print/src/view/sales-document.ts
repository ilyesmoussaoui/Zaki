import { amountInWordsAr, amountInWordsFr } from '@zaki/fiscal-engine';
import { formatAmount, formatDate, formatQuantity, formatRate } from '@zaki/i18n';
import { Decimal } from 'decimal.js';
import { printMessages } from '../messages.js';
import type { SalesDocumentPrint } from '../model/index.js';
import { PrintDataError } from './errors.js';
import {
  amountOrNothing,
  asSentence,
  customFieldsView,
  dateOrNothing,
  inLocale,
  isZero,
  lotsView,
  partyView,
  type PrintLocale,
  refView,
  sum,
  transportView,
  translatorFor,
} from './format.js';
import type { DocumentView } from './types.js';

/**
 * A wrong total on paper cannot be taken back, so the page is refused when its own figures
 * disagree. Nothing is corrected here: the amounts belong to the module that validated them.
 */
function checkTotals(document: SalesDocumentPrint): void {
  const expected: [name: string, stated: string, computed: Decimal][] = [
    ['totalHt', document.totalHt, sum(document.lines.map((line) => line.lineHt))],
    ['taxes', document.totalTva, sum(document.taxes.map((tax) => tax.tvaAmount))],
    ['totalTtc', document.totalTtc, sum([document.totalHt, document.totalTva])],
    [
      'globalDiscountAmount',
      document.globalDiscountAmount,
      sum(document.lines.map((line) => line.globalDiscountShare)),
    ],
    [
      'netPayable',
      document.netPayable,
      sum([
        document.totalTtc,
        document.stampDuty,
        ...document.deposits.map((deposit) => deposit.amount),
      ]),
    ],
  ];
  for (const [name, stated, computed] of expected) {
    if (!computed.equals(stated)) {
      throw new PrintDataError(`${name} is ${stated}, its parts add up to ${computed.toFixed()}`);
    }
  }
}

const NET_LABEL = {
  DEVIS: 'netEstimate',
  BC: 'netEstimate',
  BL: 'netPayable',
  FACTURE: 'netPayable',
  AVOIR: 'netCredit',
} as const;

export function salesDocumentView(document: SalesDocumentPrint, locale: PrintLocale): DocumentView {
  checkTotals(document);
  const t = translatorFor(locale);
  const titleKey =
    document.documentType === 'FACTURE' && document.period
      ? 'FACTURE_RECAPITULATIVE'
      : document.documentType;
  const { payment, transport } = document;
  const hasStamp = !isZero(document.stampDuty);
  const withWords = !new Decimal(document.netPayable).isNegative();
  const isCashDue = payment?.mode === 'CASH' && !payment.isCollected;
  const prepaid = sum(document.prepayments.map((item) => item.amount));
  const isPrepaid = !prepaid.isZero();
  const stampWasPaid = document.prepayments.some((item) => !isZero(item.stampDuty));
  const words = {
    fr: document.amountInWordsFr ?? amountInWordsFr(document.totalTtc),
    ar: document.amountInWordsAr ?? amountInWordsAr(document.totalTtc),
  };
  const netDiffers = withWords && !new Decimal(document.netPayable).equals(document.totalTtc);
  const wordsKey = `words${document.documentType}` as const;
  const netWordsKey = hasStamp && document.deposits.length === 0 ? 'wordsWithStamp' : 'wordsNet';

  return {
    title: printMessages[locale][titleKey],
    number: document.number,
    paperColour: PAPER[document.documentType],
    proof:
      document.proof && document.number
        ? {
            sellerNif: document.seller.nif ?? '',
            number: document.number,
            issueDate: document.issueDate,
            totalTtc: document.totalTtc,
            ...document.proof,
          }
        : null,
    isDraft: document.number === null,
    cancelledBy: document.cancelledBy,
    cancelledMark: document.documentType === 'FACTURE' ? 'cancelledFacture' : 'cancelledOther',
    signatures:
      document.documentType === 'DEVIS' || document.documentType === 'BC'
        ? ['signatureSeller', 'signatureCustomer']
        : ['signatureSeller', 'signatureBuyer'],
    legal: document.documentType === 'DEVIS' || document.documentType === 'BC' ? QUOTE : INVOICE,
    view: {
      title: printMessages[locale][titleKey],
      titleOther: printMessages[locale === 'ar' ? 'fr' : 'ar'][titleKey],
      number: document.number ?? '',
      draftNotice: document.number === null ? t('draftNotice') : '',
      issueDate: formatDate(document.issueDate),
      dueDate: payment?.mode === 'ON_CREDIT' ? '' : dateOrNothing(document.dueDate),
      validUntil: dateOrNothing(document.validUntil),
      deliveryDate: dateOrNothing(document.deliveryDate),
      period: document.period
        ? t('range', {
            from: formatDate(document.period.start),
            to: formatDate(document.period.end),
          })
        : '',
      seller: partyView(document.seller, locale),
      buyer: partyView(
        document.buyerIsConsumer
          ? { ...document.buyer, rc: null, nif: null, nis: null, ai: null }
          : document.buyer,
        locale,
      ),
      sources: document.sources.map(refView),
      // Up to three fit under the date; a monthly summary lists its BLs in their own block.
      fewSources: document.sources.length <= 3 ? document.sources.map(refView) : [],
      manySources: document.sources.length > 3 ? document.sources.map(refView) : [],
      corrects: document.corrects ? refView(document.corrects) : { number: '', date: '' },
      avoirReason: document.avoirReason === null ? '' : t(document.avoirReason),
      customerOrderRef: document.customerOrderRef ?? '',
      deliveryAddress: document.deliveryAddress ?? '',
      transport: transportView(transport),

      hasDiscounts: document.lines.some((line) => !isZero(line.discountRate) || line.isFreeGoods),
      lines: document.lines.map((line) => ({
        reference: line.reference ?? '',
        description: inLocale(locale, line.description, line.descriptionAr),
        unit: inLocale(locale, line.packagingLabel ?? '', line.packagingLabelAr),
        quantity: formatQuantity(line.quantity),
        unitPrice: formatAmount(line.unitPriceHt),
        discount: line.isFreeGoods
          ? formatRate('100')
          : isZero(line.discountRate)
            ? ''
            : formatRate(line.discountRate),
        isFree: line.isFreeGoods,
        tvaRate: isZero(line.tvaRate) ? t('exempt') : formatRate(line.tvaRate),
        // Before the document discount, which has its own row under the lines.
        amount: formatAmount(sum([line.lineHt, line.globalDiscountShare]).toFixed(4)),
        lots: lotsView(line.lots),
        customFields: customFieldsView(line.customFields, locale).customFields,
      })),
      taxes: document.taxes.map((tax) => ({
        rate: isZero(tax.tvaRate) ? t('exempt') : formatRate(tax.tvaRate),
        base: formatAmount(tax.baseHt),
        amount: formatAmount(tax.tvaAmount),
      })),
      exemptions: document.taxes
        .filter((tax) => tax.exemptionReason !== null)
        .map((tax) => ({ reason: tax.exemptionReason ?? '' })),
      linesTotal: isZero(document.globalDiscountAmount)
        ? ''
        : formatAmount(sum([document.totalHt, document.globalDiscountAmount]).toFixed(4)),
      globalDiscount: isZero(document.globalDiscountAmount)
        ? ''
        : `-${formatAmount(document.globalDiscountAmount)}`,
      totalHt: formatAmount(document.totalHt),
      totalTva: formatAmount(document.totalTva),
      totalTtc: formatAmount(document.totalTtc),
      stampDuty: amountOrNothing(document.stampDuty),
      stampNotice: [
        ...(stampWasPaid ? [t('stampPaid')] : []),
        ...(isCashDue && !hasStamp ? [t('stampNotice')] : []),
      ].join(' '),
      deposits: document.deposits.map((deposit) => ({
        label: inLocale(locale, deposit.label, deposit.labelAr),
        quantity: formatQuantity(deposit.quantity),
        unitDeposit: formatAmount(deposit.unitDeposit),
        amount: formatAmount(deposit.amount),
      })),
      netPayable: formatAmount(document.netPayable),
      prepaid: isPrepaid ? `-${formatAmount(prepaid.toFixed(4))}` : '',
      leftToPay: isPrepaid
        ? formatAmount(new Decimal(document.netPayable).minus(prepaid).toFixed(4))
        : '',
      // A monthly invoice may have dozens: its BLs are listed, and each receipt names its own.
      prepayments:
        document.prepayments.length > 4
          ? []
          : document.prepayments.map((item) => ({
              ...refView(item),
              amount: formatAmount(item.amount),
              stampDuty: amountOrNothing(item.stampDuty),
            })),
      netLabel: t(NET_LABEL[document.documentType]),

      // Both languages, whichever the page is in.
      words: {
        introFr: printMessages.fr[wordsKey],
        fr: asSentence(words.fr),
        introAr: printMessages.ar[wordsKey],
        ar: `${words.ar}.`,
        netIntroFr: netDiffers ? printMessages.fr[netWordsKey] : '',
        netFr: netDiffers ? asSentence(amountInWordsFr(document.netPayable)) : '',
        netIntroAr: netDiffers ? printMessages.ar[netWordsKey] : '',
        netAr: netDiffers ? `${amountInWordsAr(document.netPayable)}.` : '',
      },
      payment: {
        mode: payment ? t(payment.mode) : '',
        reference: payment?.reference ?? '',
        date: dateOrNothing(payment?.date ?? null),
        dateLabel: t(payment?.isCollected ? 'paymentDate' : 'dueDate'),
      },
      notes: document.notes ?? '',
      ...customFieldsView(document.customFields, locale),
    },
  };
}

const PAPER = {
  DEVIS: 'devis',
  BC: 'bc',
  BL: 'bl',
  FACTURE: 'sheet',
  AVOIR: 'avoir',
} as const;

const PARTIES = ['seller', 'buyer'].flatMap((party) =>
  ['name', 'legalForm', 'activity', 'address', 'rc', 'nif', 'nis', 'ai'].map(
    (field) => `${party}.${field}`,
  ),
);
/** Decree 05-468 arts. 3 to 17, as listed in fiscal-dz.md section 7. `a|b`: either will do. */
const INVOICE = [
  ...['title', 'number|draftNotice', 'issueDate', 'period', ...PARTIES],
  ...['seller.capital', 'seller.phone'],
  ...['lines.description', 'lines.quantity', 'lines.unitPrice', 'lines.discount', 'lines.amount'],
  ...['lines.tvaRate', 'taxes.rate', 'taxes.base', 'taxes.amount', 'exemptions.reason'],
  ...['globalDiscount', 'totalHt', 'totalTva', 'totalTtc', 'stampDuty', 'stampNotice'],
  ...['deposits.label', 'deposits.amount', 'netPayable'],
  ...['words.fr|words.ar', 'words.netFr|words.netAr'],
  ...['payment.mode', 'payment.reference', 'payment.date'],
  ...['sources.number|fewSources.number|manySources.number'],
  ...['sources.date|fewSources.date|manySources.date', 'corrects.number', 'corrects.date'],
  ...['transport.driver', 'transport.driverId', 'transport.vehicle'],
  ...['transport.authorizationNo', 'transport.authorizationDate'],
  ...['slot.signatures', 'slot.proof'],
];
const QUOTE = [
  ...['title', 'number|draftNotice', 'issueDate', 'validUntil', 'seller.name', 'buyer.name'],
  ...['lines.description', 'lines.quantity', 'lines.unitPrice', 'lines.discount', 'lines.amount'],
  ...['globalDiscount', 'totalHt', 'totalTva', 'totalTtc', 'netPayable'],
];
