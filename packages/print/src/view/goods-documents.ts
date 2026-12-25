import { formatAmount, formatDate, formatQuantity, formatRate } from '@zaki/i18n';
import { printMessages } from '../messages.js';
import type { PurchaseDocumentPrint, StockSlipPrint } from '../model/index.js';
import { PrintDataError } from './errors.js';
import {
  amountOrNothing,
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

const withUnit = (quantity: string, unit: string) =>
  [formatQuantity(quantity), unit].filter(Boolean).join('\u00a0');

export function purchaseDocumentView(
  document: PurchaseDocumentPrint,
  locale: PrintLocale,
): DocumentView {
  const { totals } = document;
  if (totals && !sum([totals.totalHt, totals.totalTva]).equals(totals.totalTtc)) {
    throw new PrintDataError(`Purchase ${document.number ?? 'draft'}: HT and TVA miss the TTC`);
  }
  const t = translatorFor(locale);
  return {
    title: t(document.documentType),
    number: document.number,
    paperColour: document.documentType === 'BON_COMMANDE' ? 'bc' : 'bl',
    proof:
      document.proof && document.number
        ? {
            sellerNif: document.company.nif ?? '',
            number: document.number,
            issueDate: document.issueDate,
            totalTtc: totals?.totalTtc ?? '0',
            ...document.proof,
          }
        : null,
    isDraft: document.number === null,
    cancelledBy: null,
    cancelledMark: 'cancelledOther',
    signatures:
      document.documentType === 'BON_COMMANDE'
        ? ['signatureCompany', 'signatureSupplier']
        : ['signatureWarehouse', 'signatureDriver'],
    legal: [],
    view: {
      title: t(document.documentType),
      titleOther: printMessages[locale === 'ar' ? 'fr' : 'ar'][document.documentType],
      number: document.number ?? '',
      draftNotice: document.number === null ? t('draftNotice') : '',
      issueDate: formatDate(document.issueDate),
      expectedDate: dateOrNothing(document.expectedDate),
      company: partyView(document.company, locale),
      supplier: partyView(document.supplier, locale),
      deliveryAddress: document.deliveryAddress ?? '',
      sources: document.sources.map(refView),
      hasPrices: document.lines.some((line) => line.unitPriceHt !== null),
      hasDiscounts: document.lines.some((line) => !isZero(line.discountRate)),
      lines: document.lines.map((line) => ({
        reference: line.reference ?? '',
        supplierReference: line.supplierReference ?? '',
        description: inLocale(locale, line.description, line.descriptionAr),
        unit: inLocale(locale, line.packagingLabel ?? '', line.packagingLabelAr),
        quantity: formatQuantity(line.quantity),
        unitPrice: line.unitPriceHt === null ? '' : formatAmount(line.unitPriceHt),
        discount: isZero(line.discountRate) ? '' : formatRate(line.discountRate),
        tvaRate:
          line.tvaRate === null
            ? ''
            : isZero(line.tvaRate)
              ? t('exempt')
              : formatRate(line.tvaRate),
        amount: line.lineHt === null ? '' : formatAmount(line.lineHt),
        lots: lotsView(line.lots),
      })),
      totalHt: totals ? formatAmount(totals.totalHt) : '',
      totalTva: totals ? formatAmount(totals.totalTva) : '',
      totalTtc: totals ? formatAmount(totals.totalTtc) : '',
      notes: document.notes ?? '',
    },
  };
}

export function stockSlipView(slip: StockSlipPrint, locale: PrintLocale): DocumentView {
  const t = translatorFor(locale);
  const place = (value: StockSlipPrint['from']) => ({
    name: inLocale(locale, value.name, value.nameAr),
    address: value.address ?? '',
  });
  return {
    title: t(slip.slipType),
    number: slip.number,
    paperColour: 'transfert',
    proof:
      slip.proof && slip.number
        ? {
            sellerNif: slip.company.nif ?? '',
            number: slip.number,
            issueDate: slip.issueDate,
            totalTtc: '0',
            ...slip.proof,
          }
        : null,
    isDraft: slip.number === null,
    cancelledBy: null,
    cancelledMark: 'cancelledOther',
    signatures: ['signatureWarehouse', 'signatureDriver'],
    // Goods that travel need this slip with them (decree 05-468 arts. 12 and 13).
    legal: [
      ...['title', 'number|draftNotice', 'issueDate', 'company.name', 'company.address'],
      ...['company.rc', 'company.nif', 'company.nis', 'from.name', 'to.name'],
      ...['transport.driver', 'transport.driverId', 'transport.vehicle'],
      ...['transport.authorizationNo', 'transport.authorizationDate'],
      ...[
        'lines.description',
        'lines.packages|lines.packagingQuantity',
        'lines.pieces|lines.baseQuantity',
      ],
      ...['slot.signatures', 'slot.proof'],
    ],
    view: {
      title: t(slip.slipType),
      titleOther: printMessages[locale === 'ar' ? 'fr' : 'ar'][slip.slipType],
      number: slip.number ?? '',
      draftNotice: slip.number === null ? t('draftNotice') : '',
      issueDate: formatDate(slip.issueDate),
      company: partyView(slip.company, locale),
      from: place(slip.from),
      to: place(slip.to),
      transport: transportView(slip.transport),
      route: slip.route ?? '',
      tourNumber: slip.tourNumber ?? '',
      openingCash: amountOrNothing(slip.openingCash),
      lines: slip.lines.map((line) => ({
        reference: line.reference ?? '',
        description: inLocale(locale, line.description, line.descriptionAr),
        unit: inLocale(locale, line.packagingLabel ?? '', line.packagingLabelAr),
        packagingQuantity: formatQuantity(line.packagingQuantity),
        baseQuantity: formatQuantity(line.baseQuantity),
        baseUnit: inLocale(locale, line.baseUnit, line.baseUnitAr),
        // One value, so that a French name on an Arabic line keeps its number in front of it.
        packages: withUnit(
          line.packagingQuantity,
          inLocale(locale, line.packagingLabel ?? '', line.packagingLabelAr),
        ),
        pieces: withUnit(line.baseQuantity, inLocale(locale, line.baseUnit, line.baseUnitAr)),
        lots: lotsView(line.lots),
      })),
      totalPackages: formatQuantity(
        sum(slip.lines.map((line) => line.packagingQuantity)).toFixed(4),
      ),
      notes: slip.notes ?? '',
      ...customFieldsView(slip.customFields, locale),
    },
  };
}
