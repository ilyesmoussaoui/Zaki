import { describe, expect, it } from 'vitest';
import { canonicalize, sha256Hex, type CanonicalValue } from './canonical.js';

describe('canonical form', () => {
  it('reproduces the published test vector', () => {
    const text = canonicalize({
      type: 'FACTURE',
      total_ttc: '21438.4200',
      schema: 'sales_document.v1',
      number: 'FAC-2027-000001',
      notes: null,
      issue_date: '2027-01-04',
      buyer: { nif: '001216098765432', name_ar: 'البركة', name: 'SARL E\u0301picerie El Baraka' },
    });
    expect(sha256Hex(text)).toBe(
      'a292e6974d0a3669c32d3ac8b891da351bc2dc420f344dd20f62d001fab5b105',
    );
  });
  it('escapes only what JSON.stringify escapes, and sorts by code unit', () => {
    expect(canonicalize({ b: '"\\\n', B: ['é/', true], a: {} })).toBe(
      '{"B":["é/",true],"a":{},"b":"\\"\\\\\\n"}',
    );
  });
  it.each([
    ['a number', { a: 1 }],
    ['undefined', { a: undefined }],
    ['a date', { a: new Date(0) }],
    ['a sparse array', { a: new Array(1) }],
    ['a lone surrogate', { a: '\ud800' }],
    ['a key that is not ASCII', { é: '1' }],
  ])('refuses %s', (_, value) => {
    expect(() => canonicalize(value as unknown as CanonicalValue)).toThrow();
  });
});
