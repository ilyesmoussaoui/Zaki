import { amountInWordsAr, amountInWordsFr } from '@zaki/fiscal-engine';
import {
  formatAmount,
  formatCount,
  formatDate,
  formatInstant,
  formatQuantity,
  formatRate,
} from '@zaki/i18n';
import { Decimal } from 'decimal.js';
import { printMessages } from '../messages.js';
import {
  type CustomerStatementPrint,
  type PaymentReceiptPrint,
  printParty,
  type ZClosingPrint,
} from '../model/index.js';
import { PrintDataError } from './errors.js';
import {
  amountOrNothing,
  asSentence,
  dateOrNothing,
  isZero,
  partyView,
  type PrintLocale,
  refView,
  sum,
  translatorFor,
} from './format.js';
import type { DocumentView } from './types.js';

const otherLocale = (locale: PrintLocale): PrintLocale => (locale === 'ar' ? 'fr' : 'ar');
const PLAIN = {
  isDraft: false,
  cancelledBy: null,
  cancelledMark: 'cancelledOther',
} as const;

const RECEIPT_WORDS = {
  RECEIVED: {
    titleKey: 'PAYMENT_RECEIVED',
    introKey: 'wordsReceipt',
    totalKey: 'totalReceived',
    // A client, or a supplier who gives money back.
    partnerKey: 'payer',
  },
  REFUNDED: {
    titleKey: 'PAYMENT_REFUNDED',
    introKey: 'wordsRefund',
    totalKey: 'totalRefunded',
    partnerKey: 'customer',
  },
  PAID: {
    titleKey: 'PAYMENT_PAID',
    introKey: 'wordsPaid',
    totalKey: 'totalPaid',
    partnerKey: 'beneficiary',
  },
} as const;
/** Every field is empty, so its row disappears. */
const NOBODY = { ...printParty.parse({ legalName: '-', address: '' }), legalName: '' };

export function paymentReceiptView(
  receipt: PaymentReceiptPrint,
  locale: PrintLocale,
): DocumentView {
  const { partner } = receipt;
  if (!partner && !receipt.label) {
    throw new PrintDataError(`Receipt ${receipt.number}: neither a partner nor a reason`);
  }
  if (!sum([receipt.amount, receipt.stampDuty, receipt.stampCredit]).equals(receipt.total)) {
    throw new PrintDataError(`Receipt ${receipt.number}: amount and stamp duty miss the total`);
  }
  const allocated = sum([...receipt.allocations.map((item) => item.amount), receipt.unallocated]);
  if (partner && !allocated.equals(receipt.amount)) {
    throw new PrintDataError(`Receipt ${receipt.number}: allocations miss the amount`);
  }
  const t = translatorFor(locale);
  const { titleKey, introKey, totalKey, partnerKey } = RECEIPT_WORDS[receipt.direction];
  return {
    ...PLAIN,
    title: t(titleKey),
    number: receipt.number,
    paperColour: 'sheet',
    proof: receipt.proof && {
      sellerNif: receipt.company.nif ?? '',
      number: receipt.number,
      issueDate: receipt.issueDate,
      totalTtc: receipt.total,
      ...receipt.proof,
    },
    signatures: ['signatureCashier', partnerKey],
    legal: [
      ...['title', 'number', 'issueDate', 'company.name', 'partner.name', 'label'],
      ...['payment.mode', 'payment.reference', 'amount', 'stampDuty', 'stampCredit', 'total'],
      ...['words.fr|words.ar', 'slot.proof'],
    ],
    view: {
      title: t(titleKey),
      titleOther: printMessages[otherLocale(locale)][titleKey],
      number: receipt.number,
      issueDate: formatDate(receipt.issueDate),
      company: partyView(receipt.company, locale),
      partnerLabel: t(partnerKey),
      partner: partyView(partner ?? NOBODY, locale),
      label: receipt.label ?? '',
      payment: {
        mode: t(receipt.mode),
        reference: receipt.reference ?? '',
        bank: receipt.bank ?? '',
        dueDate: dateOrNothing(receipt.dueDate),
      },
      amount: formatAmount(receipt.amount),
      stampDuty: amountOrNothing(receipt.stampDuty),
      stampCredit: amountOrNothing(receipt.stampCredit),
      total: formatAmount(receipt.total),
      totalLabel: t(totalKey),
      words: {
        introFr: printMessages.fr[introKey],
        fr: asSentence(amountInWordsFr(receipt.total)),
        introAr: printMessages.ar[introKey],
        ar: `${amountInWordsAr(receipt.total)}.`,
      },
      allocations: receipt.allocations.map((item) => ({
        ...refView(item),
        amount: formatAmount(item.amount),
      })),
      unallocated: partner ? amountOrNothing(receipt.unallocated) : '',
      balanceAfter: receipt.balanceAfter === null ? '' : formatAmount(receipt.balanceAfter),
      cashier: receipt.cashier ?? '',
      notes: receipt.notes ?? '',
    },
  };
}

export function customerStatementView(
  statement: CustomerStatementPrint,
  locale: PrintLocale,
): DocumentView {
  const t = translatorFor(locale);
  let balance = new Decimal(statement.openingBalance);
  let debit = new Decimal(0);
  let credit = new Decimal(0);
  const entries = statement.entries.map((entry) => {
    const amount = new Decimal(entry.amount);
    balance = balance.plus(amount);
    if (amount.isNegative()) credit = credit.minus(amount);
    else debit = debit.plus(amount);
    return {
      date: formatDate(entry.date),
      dueDate: dateOrNothing(entry.dueDate),
      operation: t(entry.kind),
      reference: entry.reference ?? '',
      label: entry.label ?? '',
      debit: amount.isNegative() ? '' : formatAmount(amount.toFixed(4)),
      credit: amount.isNegative() ? formatAmount(amount.negated().toFixed(4)) : '',
      balance: formatAmount(balance.toFixed(4)),
    };
  });
  if (!balance.equals(statement.closingBalance)) {
    throw new PrintDataError(
      `Closing balance is ${statement.closingBalance}, the entries lead to ${balance.toFixed()}`,
    );
  }
  const { aging } = statement;
  const uninvoiced = new Decimal(statement.uninvoicedDeliveries ?? '0');
  const due = balance.plus(uninvoiced);
  return {
    ...PLAIN,
    title: t('CUSTOMER_STATEMENT'),
    number: '',
    paperColour: 'sheet',
    proof: null,
    signatures: ['signatureCompany', 'signatureCustomer'],
    legal: [
      ...['title', 'range', 'company.name', 'customer.name', 'openingBalance'],
      ...['entries.date', 'entries.debit', 'entries.credit', 'closingBalance'],
    ],
    view: {
      title: t('CUSTOMER_STATEMENT'),
      titleOther: printMessages[otherLocale(locale)].CUSTOMER_STATEMENT,
      range: t('range', { from: formatDate(statement.from), to: formatDate(statement.to) }),
      company: partyView(statement.company, locale),
      customer: partyView(statement.customer, locale),
      openingLabel: t('openingBalance', { date: formatDate(statement.from) }),
      openingBalance: formatAmount(statement.openingBalance),
      entries,
      totalDebit: formatAmount(debit.toFixed(4)),
      totalCredit: formatAmount(credit.toFixed(4)),
      accountBalance: uninvoiced.isZero() ? '' : formatAmount(balance.toFixed(4)),
      uninvoicedDeliveries: uninvoiced.isZero() ? '' : formatAmount(uninvoiced.toFixed(4)),
      closingLabel: t(due.isNegative() ? 'balanceInFavour' : 'balanceDue'),
      closingBalance: formatAmount(due.abs().toFixed(4)),
      hasAging: aging !== null,
      aging: {
        notDue: aging ? formatAmount(aging.notDue) : '',
        days0To30: aging ? formatAmount(aging.days0To30) : '',
        days31To60: aging ? formatAmount(aging.days31To60) : '',
        days61To90: aging ? formatAmount(aging.days61To90) : '',
        over90: aging ? formatAmount(aging.over90) : '',
      },
      creditLimit: amountOrNothing(statement.creditLimit),
      pendingInstruments: amountOrNothing(statement.pendingInstruments),
    },
  };
}

export function zClosingView(closing: ZClosingPrint, locale: PrintLocale): DocumentView {
  const { cash, sales } = closing;
  const expected = sum([cash.opening, cash.receipts, cash.stampDuty, cash.transfers, cash.other])
    .minus(cash.refunds)
    .minus(cash.expenses)
    .minus(cash.supplierPayments);
  if (!expected.equals(cash.expected) || !expected.plus(cash.difference).equals(cash.counted)) {
    throw new PrintDataError(`Closing ${closing.number}: the cash figures do not add up`);
  }
  const t = translatorFor(locale);
  return {
    ...PLAIN,
    title: t('Z_CLOSING'),
    number: closing.number,
    paperColour: 'sheet',
    proof: closing.proof && {
      sellerNif: closing.company.nif ?? '',
      number: closing.number,
      issueDate: closing.businessDate,
      totalTtc: sales.totalTtc,
      ...closing.proof,
    },
    signatures: ['signatureCashier', 'signatureManager'],
    legal: [
      ...['title', 'number', 'businessDate', 'coversFrom', 'company.name', 'cashbox'],
      ...['cash.opening', 'cash.receipts', 'cash.stampDuty', 'cash.refunds', 'cash.expenses'],
      ...[
        'cash.supplierPayments',
        'cash.transfers',
        'cash.other',
        'cash.expected',
        'cash.counted',
        'cash.difference',
      ],
      ...['otherModes.total', 'rates.base', 'rates.tva', 'totalTtc', 'avoirsTtc'],
      ...['series.first', 'series.last', 'runningTotal', 'slot.proof'],
    ],
    view: {
      title: t('Z_CLOSING'),
      titleOther: printMessages[otherLocale(locale)].Z_CLOSING,
      number: closing.number,
      company: partyView(closing.company, locale),
      cashbox: closing.cashbox,
      cashier: closing.cashier ?? '',
      businessDate: formatDate(closing.businessDate),
      coversFrom: dateOrNothing(closing.coversFrom),
      closedAt: formatInstant(closing.closedAt),
      cash: {
        opening: formatAmount(cash.opening),
        receipts: formatAmount(cash.receipts),
        stampDuty: formatAmount(cash.stampDuty),
        refunds: formatAmount(cash.refunds),
        expenses: formatAmount(cash.expenses),
        supplierPayments: amountOrNothing(cash.supplierPayments),
        transfers: formatAmount(cash.transfers),
        other: amountOrNothing(cash.other),
        expected: formatAmount(cash.expected),
        counted: formatAmount(cash.counted),
        difference: formatAmount(cash.difference),
        // Without a reason, a difference is only centimes that nobody could pay.
        differenceReason:
          cash.differenceReason ?? (new Decimal(cash.difference).isZero() ? '' : t('rounding')),
      },
      denominations: closing.denominations
        .filter((item) => item.count > 0)
        .map((item) => ({
          value: formatQuantity(item.value),
          count: formatCount(item.count),
          total: formatAmount(new Decimal(item.value).times(item.count).toFixed(4)),
        })),
      otherModes: closing.otherModes.map((item) => ({
        mode: t(item.mode),
        count: formatCount(item.count),
        total: formatAmount(item.total),
      })),
      documentCount: formatCount(sales.documentCount),
      rates: sales.byRate.map((rate) => ({
        rate: isZero(rate.tvaRate) ? t('exempt') : formatRate(rate.tvaRate),
        base: formatAmount(rate.baseHt),
        tva: formatAmount(rate.tvaAmount),
      })),
      totalTtc: formatAmount(sales.totalTtc),
      avoirsTtc: formatAmount(sales.avoirsTtc),
      series: closing.series.map(({ first, last }) => ({ first, last })),
      runningTotal: formatAmount(closing.runningTotal),
      chainRange: closing.chainRange
        ? t('range', { from: closing.chainRange.first, to: closing.chainRange.last })
        : '',
    },
  };
}
