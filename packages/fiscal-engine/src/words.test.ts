import { describe, expect, it } from 'vitest';
import { amountInWordsAr, amountInWordsFr } from './words.js';

describe('amount in words, French', () => {
  // fiscal-dz.md section 7.5, every line of the table.
  it.each([
    ['1.00', 'un dinar algérien'],
    ['71.00', 'soixante et onze dinars algériens'],
    ['80.00', 'quatre-vingts dinars algériens'],
    ['280.01', 'deux cent quatre-vingts dinars algériens et un centime'],
    ['80000.00', 'quatre-vingt mille dinars algériens'],
    [
      '21653.42',
      'vingt et un mille six cent cinquante-trois dinars algériens et quarante-deux centimes',
    ],
    ['1000000.00', 'un million de dinars algériens'],
    [
      '2300591.95',
      'deux millions trois cent mille cinq cent quatre-vingt-onze dinars algériens et quatre-vingt-quinze centimes',
    ],
  ])('%s', (amount, words) => {
    expect(amountInWordsFr(amount)).toBe(words);
  });

  it.each([
    ['0', 'zéro dinar algérien'],
    ['0.5', 'zéro dinar algérien et cinquante centimes'],
    ['2', 'deux dinars algériens'],
    ['81', 'quatre-vingt-un dinars algériens'],
    ['91', 'quatre-vingt-onze dinars algériens'],
    ['99', 'quatre-vingt-dix-neuf dinars algériens'],
    ['200', 'deux cents dinars algériens'],
    ['201', 'deux cent un dinars algériens'],
    ['1000', 'mille dinars algériens'],
    ['1001', 'mille un dinars algériens'],
    ['200000', 'deux cent mille dinars algériens'],
    ['280000000', 'deux cent quatre-vingts millions de dinars algériens'],
    ['1000100', 'un million cent dinars algériens'],
    ['1001000', 'un million mille dinars algériens'],
    ['3000000000', 'trois milliards de dinars algériens'],
    [
      '400671.5000',
      'quatre cent mille six cent soixante et onze dinars algériens et cinquante centimes',
    ],
  ])('%s', (amount, words) => {
    expect(amountInWordsFr(amount)).toBe(words);
  });
});

describe('amount in words, Arabic', () => {
  // The first line is from fiscal-dz.md. The others follow the same grammar and still need the
  // sign-off of a native reader that section 7.5 asks for.
  it.each([
    ['1190.50', 'ألف ومائة وتسعون ديناراً جزائرياً وخمسون سنتيماً'],
    ['0', 'صفر دينار جزائري'],
    ['1', 'دينار جزائري واحد'],
    ['2', 'ديناران جزائريان'],
    ['3', 'ثلاثة دنانير جزائرية'],
    ['10', 'عشرة دنانير جزائرية'],
    ['11', 'أحد عشر ديناراً جزائرياً'],
    ['12.02', 'اثنا عشر ديناراً جزائرياً وسنتيمان'],
    ['25', 'خمسة وعشرون ديناراً جزائرياً'],
    ['100', 'مائة دينار جزائري'],
    ['101', 'مائة ودينار جزائري واحد'],
    ['103.01', 'مائة وثلاثة دنانير جزائرية وسنتيم واحد'],
    ['200', 'مائتا دينار جزائري'],
    ['1000', 'ألف دينار جزائري'],
    ['2000', 'ألفا دينار جزائري'],
    ['2200', 'ألفان ومائتا دينار جزائري'],
    ['5000.05', 'خمسة آلاف دينار جزائري وخمسة سنتيمات'],
    ['11000', 'أحد عشر ألف دينار جزائري'],
    ['11300', 'أحد عشر ألفاً وثلاثمائة دينار جزائري'],
    ['200000', 'مائتا ألف دينار جزائري'],
    ['1000000', 'مليون دينار جزائري'],
    ['2000000', 'مليونا دينار جزائري'],
    ['3500000', 'ثلاثة ملايين وخمسمائة ألف دينار جزائري'],
    ['400671.50', 'أربعمائة ألف وستمائة وواحد وسبعون ديناراً جزائرياً وخمسون سنتيماً'],
    ['408685.50', 'أربعمائة وثمانية آلاف وستمائة وخمسة وثمانون ديناراً جزائرياً وخمسون سنتيماً'],
  ])('%s', (amount, words) => {
    expect(amountInWordsAr(amount)).toBe(words);
  });
});

describe('refused amounts', () => {
  it.each(['-1', '1.001', '1e3', '', '1 000', '1,50'])('%j', (amount) => {
    expect(() => amountInWordsFr(amount)).toThrow(TypeError);
    expect(() => amountInWordsAr(amount)).toThrow(TypeError);
  });

  it('writes every number up to 100 000 without a gap or a double space', () => {
    for (let n = 0; n <= 100_000; n += 1) {
      const words = `${amountInWordsFr(n.toString())}|${amountInWordsAr(n.toString())}`;
      if (/ {2}|undefined| \||^ |^\||و و/.test(words)) throw new Error(`${n.toString()}: ${words}`);
    }
  });
});
