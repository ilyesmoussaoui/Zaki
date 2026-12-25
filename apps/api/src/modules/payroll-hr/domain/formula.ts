import { D, Decimal, round4 } from '@zaki/fiscal-engine';

/**
 * The language of rubrique formulas: numbers, variables, + - * / ( ), comparisons and five
 * functions. Arguments are separated by `;` and decimals may use a comma, as in a French
 * spreadsheet. It is parsed and computed here with exact decimals, never run as code.
 *
 *   SI(ANCIENNETE >= 5 ; SALAIRE_BASE * 10 / 100 ; 0)
 */
export class FormulaError extends Error {
  constructor(
    readonly code:
      | 'unexpected_character'
      | 'unexpected_end'
      | 'unexpected_word'
      | 'unknown_variable'
      | 'unknown_function'
      | 'wrong_arguments'
      | 'division_by_zero'
      | 'too_complex',
    /** First character of the problem, from 0. */
    readonly position: number,
    readonly word: string | null = null,
  ) {
    super(code);
    this.name = 'FormulaError';
  }
}

type Node =
  | { readonly type: 'number'; readonly value: Decimal }
  | { readonly type: 'variable'; readonly name: string; readonly position: number }
  | { readonly type: 'negate'; readonly of: Node }
  | {
      readonly type: 'binary';
      readonly operator: string;
      readonly left: Node;
      readonly right: Node;
      readonly position: number;
    }
  | {
      readonly type: 'call';
      readonly name: FunctionName;
      readonly args: readonly Node[];
    };
export interface Formula {
  readonly root: Node;
  readonly variables: ReadonlySet<string>;
}
export type Values = Readonly<Record<string, Decimal>>;

const FUNCTIONS = {
  MIN: { least: 2, most: 10 },
  MAX: { least: 2, most: 10 },
  SI: { least: 3, most: 3 },
  ARRONDI: { least: 1, most: 2 },
  PLANCHER: { least: 1, most: 1 },
} as const;
type FunctionName = keyof typeof FUNCTIONS;
const isFunction = (name: string): name is FunctionName => Object.hasOwn(FUNCTIONS, name);

interface Token {
  readonly kind: 'number' | 'word' | 'symbol' | 'end';
  readonly text: string;
  readonly position: number;
}
const TOKEN = /\s*(?:(\d{1,14}(?:[.,]\d{1,8})?)|([A-Za-z_][A-Za-z0-9_]*)|(<=|>=|<>|[-+*/();<>=]))/y;

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  TOKEN.lastIndex = 0;
  while (source.slice(TOKEN.lastIndex).trim() !== '') {
    const start = TOKEN.lastIndex;
    const match = TOKEN.exec(source);
    if (!match) {
      const position = start + (/\S/.exec(source.slice(start))?.index ?? 0);
      throw new FormulaError('unexpected_character', position, source.charAt(position));
    }
    const [whole, number, word, symbol] = match;
    const text = number?.replace(',', '.') ?? word?.toUpperCase() ?? symbol ?? '';
    tokens.push({
      kind: number ? 'number' : word ? 'word' : 'symbol',
      text,
      position: start + whole.length - (number ?? word ?? symbol ?? '').length,
    });
  }
  tokens.push({ kind: 'end', text: '', position: source.length });
  return tokens;
}

const LEVELS = [
  ['<', '>', '<=', '>=', '=', '<>'],
  ['+', '-'],
  ['*', '/'],
] as const;
const MAX_DEPTH = 40;

export function parseFormula(source: string, known: ReadonlySet<string>): Formula {
  const tokens = tokenize(source);
  const variables = new Set<string>();
  let index = 0;
  let depth = 0;
  const end: Token = { kind: 'end', text: '', position: source.length };
  const peek = (): Token => tokens[index] ?? end;
  const next = (): Token => {
    const token = peek();
    index += 1;
    return token;
  };
  const isSymbol = (text: string) => peek().kind === 'symbol' && peek().text === text;
  const fail = (token: Token): never => {
    if (token.kind === 'end') throw new FormulaError('unexpected_end', token.position);
    throw new FormulaError('unexpected_word', token.position, token.text);
  };
  const expect = (text: string) => {
    if (!isSymbol(text)) fail(peek());
    next();
  };

  const level = (rank: number): Node => {
    const operators: readonly string[] | undefined = LEVELS[rank];
    if (!operators) return unary();
    let left = level(rank + 1);
    while (peek().kind === 'symbol' && operators.includes(peek().text)) {
      const { text: operator, position } = next();
      left = { type: 'binary', operator, left, right: level(rank + 1), position };
    }
    return left;
  };
  const unary = (): Node => {
    depth += 1;
    if (depth > MAX_DEPTH) throw new FormulaError('too_complex', peek().position);
    try {
      if (isSymbol('-')) {
        next();
        return { type: 'negate', of: unary() };
      }
      return primary();
    } finally {
      depth -= 1;
    }
  };
  const primary = (): Node => {
    const token = next();
    if (token.kind === 'number') return { type: 'number', value: D(token.text) };
    if (token.kind === 'symbol' && token.text === '(') {
      const inside = level(0);
      expect(')');
      return inside;
    }
    if (token.kind !== 'word') return fail(token);
    if (isSymbol('(')) return call(token);
    if (!known.has(token.text)) {
      throw new FormulaError('unknown_variable', token.position, token.text);
    }
    variables.add(token.text);
    return { type: 'variable', name: token.text, position: token.position };
  };
  const call = (token: Token): Node => {
    const name = token.text;
    if (!isFunction(name)) throw new FormulaError('unknown_function', token.position, name);
    expect('(');
    const args = [level(0)];
    while (isSymbol(';')) {
      next();
      args.push(level(0));
    }
    expect(')');
    const { least, most } = FUNCTIONS[name];
    if (args.length < least || args.length > most) {
      throw new FormulaError('wrong_arguments', token.position, name);
    }
    return { type: 'call', name, args };
  };

  const root = level(0);
  if (peek().kind !== 'end') fail(peek());
  return { root, variables };
}

const bit = (value: boolean): Decimal => D(value ? '1' : '0');

function compute(node: Node, values: Values): Decimal {
  switch (node.type) {
    case 'number':
      return node.value;
    case 'variable': {
      const value = values[node.name];
      if (!value) throw new FormulaError('unknown_variable', node.position, node.name);
      return value;
    }
    case 'negate':
      return compute(node.of, values).neg();
    case 'binary': {
      const left = compute(node.left, values);
      const right = compute(node.right, values);
      switch (node.operator) {
        case '+':
          return left.plus(right);
        case '-':
          return left.minus(right);
        case '*':
          return left.times(right);
        case '/':
          if (right.isZero()) throw new FormulaError('division_by_zero', node.position);
          return left.div(right);
        case '<':
          return bit(left.lt(right));
        case '>':
          return bit(left.gt(right));
        case '<=':
          return bit(left.lte(right));
        case '>=':
          return bit(left.gte(right));
        case '=':
          return bit(left.eq(right));
        default:
          return bit(!left.eq(right));
      }
    }
    case 'call': {
      // Only the chosen branch runs, so `SI(X = 0 ; 0 ; 1 / X)` is safe.
      if (node.name === 'SI') {
        const [condition, yes, no] = node.args as [Node, Node, Node];
        return compute(compute(condition, values).isZero() ? no : yes, values);
      }
      const args = node.args.map((arg) => compute(arg, values)) as [Decimal, ...Decimal[]];
      if (node.name === 'MIN') return Decimal.min(...args);
      if (node.name === 'MAX') return Decimal.max(...args);
      if (node.name === 'PLANCHER') return args[0].floor();
      const places = Number(args[1]?.toFixed(0) ?? '2');
      return args[0].toDecimalPlaces(Math.min(4, Math.max(0, places)));
    }
  }
}

/** The exact result, limited to the 4 decimals that a payslip line can hold. */
export const evaluate = (formula: Formula, values: Values): Decimal =>
  round4(compute(formula.root, values));
