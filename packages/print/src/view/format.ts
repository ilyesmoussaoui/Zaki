import { createTranslator, formatAmount, formatDate, type Locale } from '@zaki/i18n';
import { Decimal } from 'decimal.js';
import { type PrintMessageKey, printMessages } from '../messages.js';
import type { DocumentRef, PrintLot, PrintParty, PrintTransport } from '../model/index.js';
import type { ViewObject } from '../template/render.js';

/** Documents are issued in French or Arabic. An English user prints in French. */
export type PrintLocale = Exclude<Locale, 'en'>;

export type PrintTranslator = ReturnType<typeof createTranslator<typeof printMessages.fr>>;
export const translatorFor = (locale: PrintLocale): PrintTranslator =>
  createTranslator(printMessages, locale);

/** Every label without a parameter, for `{{t.totalHt}}`. */
export function labelsFor(locale: PrintLocale): ViewObject {
  const labels: Record<string, string> = {};
  for (const key of Object.keys(printMessages.fr) as PrintMessageKey[]) {
    const text: string = printMessages[locale][key];
    if (!text.includes('{')) labels[key] = text;
  }
  return labels;
}

export const isZero = (amount: string): boolean => new Decimal(amount).isZero();
export const sum = (amounts: readonly string[]): Decimal =>
  amounts.reduce((total, amount) => total.plus(amount), new Decimal(0));

/** Empty when zero, so that the row or cell leaves no trace. */
export const amountOrNothing = (amount: string | null): string =>
  amount === null || isZero(amount) ? '' : formatAmount(amount);
export const dateOrNothing = (date: string | null): string =>
  date === null ? '' : formatDate(date);

/** The text of the page's language, or the other one when it is missing. */
export const inLocale = (locale: PrintLocale, french: string, arabic: string | null): string =>
  locale === 'ar' && arabic ? arabic : french;

const LEGAL_FORMS: Readonly<Record<string, readonly [fr: string, ar: string]>> = {
  PERSONNE_PHYSIQUE: ['Personne physique', 'شخص طبيعي'],
  EURL: ['EURL', 'م.ذ.ش.و'],
  SARL: ['SARL', 'ش.ذ.م.م'],
  SPA: ['SPA', 'ش.ذ.أ'],
  SPAS: ['SPAS', 'ش.أ.ب'],
  SNC: ['SNC', 'ش.ت'],
  SCS: ['SCS', 'ش.ت.ب'],
  SCA: ['SCA', 'ش.ت.أ'],
  COOPERATIVE: ['Coopérative', 'تعاونية'],
  EPE: ['EPE', 'م.ع.إ'],
  GROUPEMENT: ['Groupement', 'تجمع'],
};

export function partyView(party: PrintParty, locale: PrintLocale): ViewObject {
  const name = inLocale(locale, party.legalName, party.legalNameAr);
  const other = locale === 'ar' ? party.legalName : (party.legalNameAr ?? '');
  const known = party.legalForm === null ? undefined : LEGAL_FORMS[party.legalForm];
  const form = known ? known[locale === 'ar' ? 1 : 0] : (party.legalForm ?? '');
  // Many companies carry their form in their name. Do not print "SARL SARL Tell".
  const isInName =
    form === '' ||
    [name, other].some((text) =>
      text.toLocaleUpperCase('fr').includes(form.toLocaleUpperCase('fr')),
    );
  return {
    name,
    nameOther: other === name ? '' : other,
    legalForm: isInName ? '' : form,
    activity: party.activity ?? '',
    address: inLocale(locale, party.address, party.addressAr),
    rc: party.rc ?? '',
    nif: party.nif ?? '',
    nis: party.nis ?? '',
    ai: party.ai ?? '',
    capital: amountOrNothing(party.shareCapital),
    phone: party.phone ?? '',
    email: party.email ?? '',
    bankAccount: party.bankAccount ?? '',
  };
}

export const refView = (ref: DocumentRef): ViewObject => ({
  number: ref.number,
  date: formatDate(ref.issueDate),
});

export const lotsView = (lots: readonly PrintLot[]): ViewObject[] =>
  lots.map((lot) => ({ code: lot.code, expiry: dateOrNothing(lot.expiryDate) }));

export const transportView = (transport: PrintTransport): ViewObject => ({
  driver: transport.driverName ?? '',
  driverId: transport.driverIdNumber ?? '',
  vehicle: transport.vehiclePlate ?? '',
  authorizationNo: transport.authorizationNo ?? '',
  authorizationDate: dateOrNothing(transport.authorizationDate),
  isPresent: Object.values(transport).some((value) => value !== null && value !== ''),
});

/** Custom fields both as a list and by key: `{{custom.route_code}}`. */
export function customFieldsView(
  fields: readonly { key: string; labelFr: string; labelAr: string; value: string }[],
  locale: PrintLocale,
): { customFields: ViewObject[]; custom: ViewObject } {
  const filled = fields.filter((field) => field.value !== '');
  return {
    customFields: filled.map((field) => ({
      label: inLocale(locale, field.labelFr, field.labelAr),
      value: field.value,
    })),
    custom: Object.fromEntries(fields.map((field) => [field.key, field.value])),
  };
}

/** A capital at the start and a full stop, for a sentence that stands alone. */
export const asSentence = (words: string): string =>
  `${words.charAt(0).toLocaleUpperCase('fr')}${words.slice(1)}.`;
