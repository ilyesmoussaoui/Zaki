import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  computeAvoir,
  computeDocument,
  remainingCredit,
  shareInProportion,
  sum,
  toAmount,
  tvaOverDays,
  type Amount,
  type CreditableLine,
  type CreditRequest,
  type LineInput,
} from './index.js';
import { DZ_2026 } from './testing/rulesets.js';

const plain = (value: Amount) => toAmount(value).replace(/00$/, '');
const centimes = (max: number) =>
  fc
    .integer({ min: 0, max })
    .map((n) => `${(n - (n % 100)) / 100}.${`${n % 100}`.padStart(2, '0')}`);

/** The invoice of fiscal-dz.md, section 5.4. */
const LINES: LineInput[] = [
  { lineNo: 1, quantity: '120', unitPrice: '85.5000', tvaCode: 'TVA19' },
  { lineNo: 2, quantity: '36', unitPrice: '142.3750', tvaCode: 'TVA9' },
  { lineNo: 3, quantity: '7.250', unitPrice: '318.4567', discounts: ['5'], tvaCode: 'TVA19' },
  { lineNo: 4, quantity: '24', unitPrice: '61.2345', tvaCode: 'EXO' },
];
const invoice = () => computeDocument(DZ_2026, { lines: LINES, discount: { rate: '2' } });

describe('worked invoice, section 5.4', () => {
  it('gives every line, share and total of the table', () => {
    const doc = invoice();
    expect(doc.lines.map((l) => [l.net, l.documentDiscountShare, l.ht].map(plain))).toEqual([
      ['10260.00', '205.20', '10054.80'],
      ['5125.50', '102.51', '5022.99'],
      ['2193.37', '43.87', '2149.50'],
      ['1469.63', '29.39', '1440.24'],
    ]);
    expect(doc.taxes.map((t) => [t.tvaCode, plain(t.base), plain(t.tva)])).toEqual([
      ['TVA19', '12204.30', '2318.82'],
      ['TVA9', '5022.99', '452.07'],
      ['EXO', '1440.24', '0.00'],
    ]);
    expect([doc.documentDiscount, doc.ht, doc.tva, doc.ttc].map(plain)).toEqual([
      '380.97',
      '18667.53',
      '2770.89',
      '21438.42',
    ]);
  });
  it('explains the way from gross to net', () => {
    const doc = invoice();
    expect(plain(doc.gross.minus(doc.lineDiscount).minus(doc.documentDiscount))).toBe('18667.53');
  });
});

describe('computeDocument', () => {
  it('multiplies several discounts before rounding once', () => {
    const line = { lineNo: 1, quantity: '3', unitPrice: '9.99', tvaCode: 'TVA19' };
    const net = (discounts: string[]) =>
      plain(computeDocument(DZ_2026, { lines: [{ ...line, discounts }] }).ht);
    expect(net(['10', '5'])).toBe('25.62'); // 29.97 × 0.9 × 0.95 = 25.62435
    expect(net(['5', '10'])).toBe('25.62');
    expect(net(['100'])).toBe('0.00');
  });
  it('rounds half a centime away from zero', () => {
    const lines = [{ lineNo: 1, quantity: '1', unitPrice: '1.0050', tvaCode: 'EXO' }];
    expect(plain(computeDocument(DZ_2026, { lines }).ht)).toBe('1.01');
  });
  it('keeps free goods out of the base (10+1)', () => {
    const line = { unitPrice: '100', tvaCode: 'TVA19' };
    const doc = computeDocument(DZ_2026, {
      lines: [
        { ...line, lineNo: 1, quantity: '10' },
        { ...line, lineNo: 2, quantity: '1', isFree: true },
      ],
      discount: { amount: '0.01' },
    });
    expect(doc.lines.map((l) => plain(l.ht))).toEqual(['999.99', '0.00']);
    expect([plain(doc.gross), plain(doc.lineDiscount)]).toEqual(['1100.00', '100.00']);
  });
  it('computes TVA once per rate, not per line', () => {
    const line = { quantity: '1', unitPrice: '0.13', tvaCode: 'TVA19' };
    const lines = [1, 2, 3].map((lineNo) => ({ ...line, lineNo }));
    // Per line it would be 3 × 0.02 = 0.06.
    expect(plain(computeDocument(DZ_2026, { lines }).tva)).toBe('0.07');
  });
  it.each<[string, Partial<LineInput>]>([
    ['QUANTITY_NOT_POSITIVE', { quantity: '0' }],
    ['PRICE_NEGATIVE', { unitPrice: '-1' }],
    ['DISCOUNT_OUT_OF_RANGE', { discounts: ['101'] }],
    ['TVA_CODE_UNKNOWN', { tvaCode: 'TVA17' }],
    ['NOT_A_DECIMAL', { quantity: '1e3' }],
    ['NOT_A_DECIMAL', { unitPrice: 0.1 as unknown as string }],
  ])('refuses with %s', (code, change) => {
    const line = { lineNo: 1, quantity: '1', unitPrice: '1', tvaCode: 'TVA19', ...change };
    expect(() => computeDocument(DZ_2026, { lines: [line] })).toThrow(code);
  });
  it('refuses a document discount above the document', () => {
    const lines = [{ lineNo: 1, quantity: '1', unitPrice: '10', tvaCode: 'TVA19' }];
    expect(() => computeDocument(DZ_2026, { lines, discount: { amount: '10.01' } })).toThrow(
      'DISCOUNT_ABOVE_TOTAL',
    );
  });
});

describe('a discount given line by line', () => {
  const line = { quantity: '1', unitPrice: '10', tvaCode: 'TVA19' };
  const lines = [
    { ...line, lineNo: 1 },
    { ...line, lineNo: 2 },
  ];
  const withShares = (shares: [number, string][]) =>
    computeDocument(DZ_2026, { lines, discount: { shares: new Map(shares) } });

  it('stays on its line', () => {
    const doc = withShares([[2, '1.50']]);
    expect(doc.lines.map((l) => plain(l.ht))).toEqual(['10.00', '8.50']);
    expect(plain(doc.documentDiscount)).toBe('1.50');
  });
  it('never exceeds the line, and is never negative', () => {
    expect(plain(withShares([[1, '10.01']]).documentDiscount)).toBe('10.00');
    expect(() => withShares([[1, '-1']])).toThrow('DISCOUNT_OUT_OF_RANGE');
  });
});

describe('tvaOverDays', () => {
  it('shares the TVA of a recapitulative invoice without losing a centime', () => {
    // 3 × R2(0.0247) would give 0.06, but the invoice prints R2(0.0741) = 0.07.
    const parts = tvaOverDays('19', ['0.13', '0.13', '0.13']);
    expect(parts.map(plain)).toEqual(['0.02', '0.03', '0.02']);
    expect(plain(sum(parts))).toBe('0.07');
  });
});

describe('shareInProportion', () => {
  it('gives the leftover centime to the first line on a tie', () => {
    expect(shareInProportion('0.01', ['5', '5', '5']).map(plain)).toEqual(['0.01', '0.00', '0.00']);
    expect(shareInProportion('0.02', ['5', '5', '5']).map(plain)).toEqual(['0.01', '0.01', '0.00']);
  });
  it('always adds up, and never takes more than a line holds', () => {
    fc.assert(
      fc.property(fc.array(centimes(5_000_000), { minLength: 1 }), fc.nat(10_000), (nets, part) => {
        const total = sum(nets).times(part).div(10_000).toDecimalPlaces(2, 1);
        const shares = shareInProportion(total, nets);
        expect(sum(shares).eq(total)).toBe(true);
        shares.forEach((s, i) => expect(s.gte(0) && s.lte(nets[i]!)).toBe(true));
      }),
    );
  });
});

/** Applies avoirs one after the other, the way the sales module does. */
function creditInTurn(lines: readonly CreditableLine[], steps: readonly CreditRequest[][]) {
  let current = [...lines];
  const creditedTva: Record<string, Amount> = {};
  return steps.map((requests) => {
    const avoir = computeAvoir({ lines: current, creditedTva }, requests);
    for (const t of avoir.taxes)
      creditedTva[t.tvaCode] = sum([creditedTva[t.tvaCode] ?? '0', t.tva]);
    current = current.map((line) => {
      const mine = avoir.lines.find((l) => l.lineNo === line.lineNo);
      if (!mine) return line;
      return mine.quantity.isZero()
        ? { ...line, correctedHt: sum([line.correctedHt, mine.ht]) }
        : {
            ...line,
            returnedQuantity: sum([line.returnedQuantity, mine.quantity]),
            returnedHt: sum([line.returnedHt, mine.ht]),
          };
    });
    return avoir;
  });
}
const creditable = (doc = invoice(), lines = LINES): CreditableLine[] =>
  doc.lines.map((l, i) => ({
    lineNo: l.lineNo,
    tvaCode: l.tvaCode,
    tvaRate: l.tvaRate,
    quantity: lines[i]!.quantity,
    ht: l.ht,
    returnedQuantity: '0',
    returnedHt: '0',
    correctedHt: '0',
  }));

describe('avoirs, section 5.6', () => {
  it('returns line 1 in two parts that add up to the invoice', () => {
    const [first, second] = creditInTurn(creditable(), [
      [{ lineNo: 1, quantity: '50' }],
      [{ lineNo: 1, quantity: '70' }],
    ]);
    expect([first!.ht, first!.tva, first!.ttc].map(plain)).toEqual([
      '4189.50',
      '796.01',
      '4985.51',
    ]);
    expect([second!.ht, second!.tva, second!.ttc].map(plain)).toEqual([
      '5865.30',
      '1114.40',
      '6979.70',
    ]);
    expect(plain(sum([first!.ttc, second!.ttc]))).toBe('11965.21');
  });
  it('credits a cancelled invoice in full', () => {
    const [all] = creditInTurn(creditable(), [remainingCredit(creditable())]);
    expect(plain(all!.ttc)).toBe('21438.42');
  });
  it('credits returned goods at their corrected price', () => {
    const line = {
      ...creditable()[0]!,
      quantity: '10',
      ht: '1000',
    };
    const [, half, rest] = creditInTurn(
      [line],
      [[{ lineNo: 1, ht: '100' }], [{ lineNo: 1, quantity: '5' }], [{ lineNo: 1, quantity: '5' }]],
    );
    expect([half!.ht, rest!.ht].map(plain)).toEqual(['450.00', '450.00']);
  });
  it.each<[string, CreditRequest[]]>([
    ['AVOIR_EMPTY', []],
    ['AVOIR_QUANTITY_EXCEEDED', [{ lineNo: 1, quantity: '120.0001' }]],
    ['AVOIR_AMOUNT_EXCEEDED', [{ lineNo: 1, ht: '10054.81' }]],
    ['AVOIR_AMOUNT_INVALID', [{ lineNo: 1, ht: '0.001' }]],
    ['AVOIR_LINE_UNKNOWN', [{ lineNo: 9, quantity: '1' }]],
    [
      'LINE_NO_DUPLICATE',
      [
        { lineNo: 1, quantity: '1' },
        { lineNo: 1, quantity: '1' },
      ],
    ],
  ])('refuses with %s', (code, requests) => {
    expect(() => computeAvoir({ lines: creditable(), creditedTva: {} }, requests)).toThrow(code);
  });
  it('adds up to the invoice however the goods come back', () => {
    const part = fc.record({
      quantity: fc.integer({ min: 1, max: 40 }),
      price: centimes(100_000),
      tvaCode: fc.constantFrom('TVA19', 'TVA9', 'EXO'),
      cuts: fc.array(fc.nat(39), { maxLength: 4 }),
    });
    fc.assert(
      fc.property(
        fc.array(part, { minLength: 1, maxLength: 5 }),
        fc.nat(100),
        (parts, discount) => {
          const lines = parts.map((p, i) => ({
            lineNo: i + 1,
            quantity: `${p.quantity}`,
            unitPrice: p.price,
            tvaCode: p.tvaCode,
          }));
          const doc = computeDocument(DZ_2026, { lines, discount: { rate: `${discount}` } });
          const steps = parts.flatMap((p, i) => {
            const bounds = [0, ...new Set(p.cuts.map((c) => c % p.quantity)), p.quantity];
            const cuts = [...new Set(bounds)].sort((a, b) => a - b);
            return cuts.slice(1).map((to, n) => [{ lineNo: i + 1, quantity: `${to - cuts[n]!}` }]);
          });
          const avoirs = creditInTurn(creditable(doc, lines), steps);
          expect(sum(avoirs.map((a) => a.ttc)).eq(doc.ttc)).toBe(true);
          avoirs.forEach((a) => expect(a.ht.gte(0) && a.tva.gte(0)).toBe(true));
        },
      ),
    );
  });
});
