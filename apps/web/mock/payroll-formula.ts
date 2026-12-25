import { D, Decimal } from '@zaki/fiscal-engine';

/** Enough of the formula language for the sample company. The API holds the real one. */
class Refusal extends Error {
  constructor(
    readonly code: string,
    readonly position: number,
    readonly word: string | null = null,
  ) {
    super(code);
  }
}
const TOKEN = /\s*(?:(\d+(?:[.,]\d+)?)|([A-Za-z_][A-Za-z0-9_]*)|(<=|>=|<>|[-+*/();<>=]))/y;
const FUNCTIONS = ['SI', 'MIN', 'MAX', 'ARRONDI', 'PLANCHER'];

export function tryFormula(source: string, values: Readonly<Record<string, string>>) {
  try {
    return { result: compute(source, values).toFixed(4), error: null };
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    return {
      result: null,
      error: { code: error.code, position: error.position, word: error.word },
    };
  }
}

function compute(source: string, values: Readonly<Record<string, string>>): Decimal {
  const tokens: { text: string; at: number }[] = [];
  TOKEN.lastIndex = 0;
  while (source.slice(TOKEN.lastIndex).trim() !== '') {
    const at = TOKEN.lastIndex;
    const match = TOKEN.exec(source);
    if (!match) throw new Refusal('unexpected_character', at, source.slice(at).trim().charAt(0));
    tokens.push({ text: match[0].trim().toUpperCase().replace(',', '.'), at });
  }
  let place = 0;
  const peek = () => tokens[place]?.text;
  const take = (expected?: string): string => {
    const token = tokens[place];
    if (!token) throw new Refusal('unexpected_end', source.length);
    if (expected !== undefined && token.text !== expected)
      throw new Refusal('unexpected_word', token.at, token.text);
    place += 1;
    return token.text;
  };
  const compare = (): Decimal => {
    const left = add();
    const sign = peek();
    if (!sign || !['<', '>', '=', '<=', '>=', '<>'].includes(sign)) return left;
    take();
    const gap = left.cmp(add());
    const holds =
      sign === '='
        ? gap === 0
        : sign === '<>'
          ? gap !== 0
          : (sign.includes('<') && gap < 0) ||
            (sign.includes('>') && gap > 0) ||
            (sign.includes('=') && gap === 0);
    return D(holds ? '1' : '0');
  };
  const add = (): Decimal => {
    let total = multiply();
    while (peek() === '+' || peek() === '-')
      total = take() === '+' ? total.plus(multiply()) : total.minus(multiply());
    return total;
  };
  const multiply = (): Decimal => {
    let total = unit();
    while (peek() === '*' || peek() === '/') {
      const at = tokens[place]?.at ?? 0;
      if (take() === '*') total = total.times(unit());
      else {
        const by = unit();
        if (by.isZero()) throw new Refusal('division_by_zero', at);
        total = total.div(by);
      }
    }
    return total;
  };
  const unit = (): Decimal => {
    const at = tokens[place]?.at ?? source.length;
    const word = take();
    if (word === '-') return unit().neg();
    if (word === '(') {
      const inside = compare();
      take(')');
      return inside;
    }
    if (/^\d/.test(word)) return D(word);
    if (!/^[A-Z_]/.test(word)) throw new Refusal('unexpected_word', at, word);
    if (peek() === '(') {
      if (!FUNCTIONS.includes(word)) throw new Refusal('unknown_function', at, word);
      take('(');
      const parts = [compare()];
      while (peek() === ';') {
        take();
        parts.push(compare());
      }
      take(')');
      const [first = D('0'), second, third] = parts;
      if (word === 'SI') {
        if (!second || !third) throw new Refusal('wrong_arguments', at, word);
        return first.isZero() ? third : second;
      }
      if (word === 'MIN') return Decimal.min(...parts);
      if (word === 'MAX') return Decimal.max(...parts);
      return word === 'PLANCHER' ? first.floor() : first.toDecimalPlaces(2);
    }
    const value = values[word];
    if (value === undefined) throw new Refusal('unknown_variable', at, word);
    return D(value);
  };
  const result = compare();
  const rest = tokens[place];
  if (rest) throw new Refusal('unexpected_word', rest.at, rest.text);
  return result;
}
