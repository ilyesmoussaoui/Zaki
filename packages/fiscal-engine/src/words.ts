/**
 * Amounts spelled out for invoices, fiscal-dz.md section 7.5.
 * Everything works on the digits of the decimal string: no float, no rounding.
 */

const AMOUNT = /^(\d{1,14})(?:\.(\d{1,4}))?$/;

interface Amount {
  /** Three-digit groups, units first: `21653` is `[653, 21]`. */
  readonly groups: readonly number[];
  readonly centimes: number;
}

function read(amount: string): Amount {
  const match = AMOUNT.exec(amount);
  if (!match) throw new TypeError(`Not a positive amount: ${JSON.stringify(amount)}`);
  const [, whole = '0', fraction = ''] = match;
  if (/[1-9]/.test(fraction.slice(2))) {
    throw new TypeError(`An amount in words has two decimals at most: ${amount}`);
  }
  const groups: number[] = [];
  for (let end = whole.length; end > 0; end -= 3) {
    groups.push(parseInt(whole.slice(end < 3 ? 0 : end - 3, end), 10));
  }
  return { groups, centimes: parseInt(fraction.slice(0, 2).padEnd(2, '0'), 10) };
}

const at = (words: readonly string[], index: number): string => {
  const word = words[index];
  if (word === undefined) throw new RangeError(`No word at ${index.toString()}`);
  return word;
};
const tensOf = (n: number) => (n - (n % 10)) / 10;
const hundredsOf = (n: number) => (n - (n % 100)) / 100;

// ---------------------------------------------------------------------------------------------
// French
// ---------------------------------------------------------------------------------------------

const FR_UNITS = [
  ...['', 'un', 'deux', 'trois', 'quatre', 'cinq', 'six', 'sept', 'huit', 'neuf', 'dix'],
  ...['onze', 'douze', 'treize', 'quatorze', 'quinze', 'seize', 'dix-sept', 'dix-huit', 'dix-neuf'],
];
const FR_TENS = ['', '', 'vingt', 'trente', 'quarante', 'cinquante', 'soixante', 'soixante'];
const FR_SCALES = ['', 'mille', 'million', 'milliard', 'billion'];

/** `plural` is false before "mille", where "vingt" and "cent" take no s. */
function frenchBelow100(n: number, plural: boolean): string {
  if (n < 20) return at(FR_UNITS, n);
  if (n >= 80) {
    if (n === 80) return plural ? 'quatre-vingts' : 'quatre-vingt';
    return `quatre-vingt-${at(FR_UNITS, n - 80)}`;
  }
  const tens = at(FR_TENS, tensOf(n));
  const rest = n >= 60 ? n - 60 : n % 10;
  if (rest === 0) return tens;
  return rest === 1 || rest === 11
    ? `${tens} et ${at(FR_UNITS, rest)}`
    : `${tens}-${at(FR_UNITS, rest)}`;
}

function frenchBelow1000(n: number, plural: boolean): string {
  const hundreds = hundredsOf(n);
  const rest = n % 100;
  const words: string[] = [];
  if (hundreds === 1) words.push('cent');
  if (hundreds > 1) {
    words.push(at(FR_UNITS, hundreds), rest === 0 && plural ? 'cents' : 'cent');
  }
  if (rest > 0) words.push(frenchBelow100(rest, plural));
  return words.join(' ');
}

function frenchInteger(groups: readonly number[]): string {
  const words: string[] = [];
  for (let scale = groups.length - 1; scale >= 0; scale -= 1) {
    const group = groups[scale] ?? 0;
    if (group === 0) continue;
    if (scale === 1) {
      words.push(group === 1 ? 'mille' : `${frenchBelow1000(group, false)} mille`);
    } else {
      words.push(frenchBelow1000(group, true));
      if (scale > 1) words.push(`${at(FR_SCALES, scale)}${group > 1 ? 's' : ''}`);
    }
  }
  return words.length ? words.join(' ') : 'zéro';
}

const isBelowTwo = (groups: readonly number[]) =>
  groups.every((group, scale) => (scale === 0 ? group < 2 : group === 0));

/** `"21653.42"` → `vingt et un mille six cent cinquante-trois dinars algériens et quarante-deux centimes`. */
export function amountInWordsFr(amount: string): string {
  const { groups, centimes } = read(amount);
  // "un million de dinars", but "un million cent dinars".
  const isRoundMillion =
    (groups[0] ?? 0) === 0 && (groups[1] ?? 0) === 0 && groups.some((group) => group > 0);
  const noun = isBelowTwo(groups) ? 'dinar algérien' : 'dinars algériens';
  const dinars = `${frenchInteger(groups)} ${isRoundMillion ? 'de ' : ''}${noun}`;
  if (centimes === 0) return dinars;
  return `${dinars} et ${frenchBelow100(centimes, true)} centime${centimes > 1 ? 's' : ''}`;
}

// ---------------------------------------------------------------------------------------------
// Arabic
// ---------------------------------------------------------------------------------------------

/** Forms a counted noun takes. Both dinar and centime are masculine. */
interface ArabicNoun {
  /** After 1, written before "واحد": دينار جزائري واحد. */
  readonly one: string;
  readonly two: string;
  /** After 3 to 10. */
  readonly few: string;
  /** After 11 to 99, in the accusative. */
  readonly many: string;
  /** After a round hundred, thousand or million, in the genitive. */
  readonly round: string;
}

const DINAR: ArabicNoun = {
  one: 'دينار جزائري واحد',
  two: 'ديناران جزائريان',
  few: 'دنانير جزائرية',
  many: 'ديناراً جزائرياً',
  round: 'دينار جزائري',
};
const CENTIME: ArabicNoun = {
  one: 'سنتيم واحد',
  two: 'سنتيمان',
  few: 'سنتيمات',
  many: 'سنتيماً',
  round: 'سنتيم',
};

interface ArabicScale {
  readonly one: string;
  readonly two: string;
  /** Dual that loses its ن because the counted noun follows directly: ألفا دينار. */
  readonly twoJoined: string;
  readonly few: string;
  readonly many: string;
}
const AR_SCALES: readonly ArabicScale[] = [
  { one: 'ألف', two: 'ألفان', twoJoined: 'ألفا', few: 'آلاف', many: 'ألفاً' },
  { one: 'مليون', two: 'مليونان', twoJoined: 'مليونا', few: 'ملايين', many: 'مليوناً' },
  { one: 'مليار', two: 'ملياران', twoJoined: 'مليارا', few: 'مليارات', many: 'ملياراً' },
  { one: 'تريليون', two: 'تريليونان', twoJoined: 'تريليونا', few: 'تريليونات', many: 'تريليوناً' },
];

/** Before a masculine noun, 3 to 10 take their feminine-looking form. */
const AR_UNITS = [
  ...['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة', 'عشرة'],
  ...['أحد عشر', 'اثنا عشر', 'ثلاثة عشر', 'أربعة عشر', 'خمسة عشر', 'ستة عشر', 'سبعة عشر'],
  ...['ثمانية عشر', 'تسعة عشر'],
];
const AR_TENS = [
  ...['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون'],
];
const AR_HUNDREDS = [
  ...['', 'مائة', 'مائتان', 'ثلاثمائة', 'أربعمائة', 'خمسمائة', 'ستمائة', 'سبعمائة', 'ثمانمائة'],
  'تسعمائة',
];

function arabicBelow100(n: number): string {
  if (n < 20) return at(AR_UNITS, n);
  const tens = at(AR_TENS, tensOf(n));
  return n % 10 === 0 ? tens : `${at(AR_UNITS, n % 10)} و${tens}`;
}

/** `isJoined`: the noun follows directly, so مائتان becomes مائتا. */
const arabicHundreds = (hundreds: number, isJoined: boolean) =>
  hundreds === 2 && isJoined ? 'مائتا' : at(AR_HUNDREDS, hundreds);

/** One group of thousands, millions and so on. `isLast`: only the dinar noun comes after it. */
function arabicScaled(group: number, scale: ArabicScale, isLast: boolean): string {
  const hundreds = hundredsOf(group);
  const rest = group % 100;
  if (rest === 0) return `${arabicHundreds(hundreds, true)} ${scale.one}`;
  const prefix = hundreds > 0 ? `${arabicHundreds(hundreds, false)} و` : '';
  if (rest === 1) return hundreds > 0 ? `${prefix}واحد ${scale.one}` : scale.one;
  if (rest === 2) {
    if (hundreds > 0) return `${prefix}اثنان ${scale.one}`;
    return isLast ? scale.twoJoined : scale.two;
  }
  if (rest <= 10) return `${prefix}${arabicBelow100(rest)} ${scale.few}`;
  return `${prefix}${arabicBelow100(rest)} ${isLast ? scale.one : scale.many}`;
}

function arabicCounted(groups: readonly number[], noun: ArabicNoun): string {
  const units = groups[0] ?? 0;
  const parts: string[] = [];
  const lowest = groups.findIndex((group) => group > 0);
  if (lowest === -1) return `صفر ${noun.round}`;
  for (let index = groups.length - 1; index > 0; index -= 1) {
    const group = groups[index] ?? 0;
    const scale = AR_SCALES[index - 1];
    if (group > 0 && scale) parts.push(arabicScaled(group, scale, index === lowest));
  }
  const hundreds = hundredsOf(units);
  const rest = units % 100;
  if (hundreds > 0) parts.push(arabicHundreds(hundreds, rest === 0));
  // The noun agrees with what stands right before it.
  if (rest === 0) return `${parts.join(' و')} ${noun.round}`;
  if (rest === 1) parts.push(noun.one);
  else if (rest === 2) parts.push(noun.two);
  else parts.push(`${arabicBelow100(rest)} ${rest <= 10 ? noun.few : noun.many}`);
  return parts.join(' و');
}

/** `"1190.50"` → `ألف ومائة وتسعون ديناراً جزائرياً وخمسون سنتيماً`. */
export function amountInWordsAr(amount: string): string {
  const { groups, centimes } = read(amount);
  const dinars = arabicCounted(groups, DINAR);
  return centimes === 0 ? dinars : `${dinars} و${arabicCounted([centimes], CENTIME)}`;
}
