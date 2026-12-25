import { describe, expect, it } from 'vitest';
import {
  chainGenesis,
  ChainVerifier,
  D,
  headsText,
  nextEntry,
  rulesetHash,
  sealGenesis,
  sealHash,
  sha256Hex,
  toAmount,
  type ChainEntry,
} from './index.js';
import { DZ_2026, withParameters } from './testing/rulesets.js';

/** Vectors of fiscal-dz.md, section 4.5. */
const id = (tail: string) => `0193f000-0000-7000-8000-${tail.padStart(12, '0')}`;
const identity = { tenantId: id('1'), dossierId: id('2'), nodeId: id('3'), chainId: id('4') };
const genesis = chainGenesis(identity);
const occurredAt = '2027-01-04T08:15:30.120Z';
const first = nextEntry(
  { chainId: identity.chainId, sequenceNo: '0', recordHash: genesis },
  {
    recordType: 'sales_document',
    recordId: id('a1'),
    occurredAt,
    payload: {
      buyer: { name: 'SARL Épicerie El Baraka', name_ar: 'البركة', nif: '001216098765432' },
      issue_date: '2027-01-04',
      notes: null,
      number: 'FAC-2027-000001',
      schema: 'sales_document.v1',
      total_ttc: '21438.4200',
      type: 'FACTURE',
    },
  },
);
const second = nextEntry(
  { ...first, chainId: identity.chainId },
  {
    recordType: 'treasury_transaction',
    recordId: id('a2'),
    occurredAt,
    payload: {
      amount: '21438.4200',
      method: 'CASH',
      schema: 'treasury_transaction.v1',
      stamp_duty: '215.0000',
      stamp_tranches: '215',
    },
  },
);

describe('published vectors', () => {
  it('chain', () => {
    expect(genesis).toBe('dd2867ae2b2bb18cccb7d6d277af1a61532a0015101338135f8b29e88003a56c');
    expect([first.payloadHash, first.recordHash]).toEqual([
      'a292e6974d0a3669c32d3ac8b891da351bc2dc420f344dd20f62d001fab5b105',
      '1a36c51a03bfa237bfc9f0f12b9c6339777c29fe67cf2e6d276f9836668eb8c9',
    ]);
    expect([second.payloadHash, second.recordHash]).toEqual([
      '8911ee7c8be055b3d69f1f939698d8cc7ac7c4a334e3c06b97b977b5e403e383',
      'ae91e672cfa185edcb51e32966c85bf8239d2ebd5bdc02bac7d65704bbc7bba8',
    ]);
  });
  it('seal', () => {
    const headsHash = sha256Hex(headsText([{ ...second, chainId: identity.chainId }]));
    expect(headsHash).toBe('9d0f7efcd460bfabd747d62d63f5d169b2d7e2fc1903fa5f946048a3172b41f0');
    const prevSealHash = sealGenesis(identity.tenantId);
    expect(prevSealHash).toBe('bf50244efad8468a49d26d74565fb96adc0802a48f33b0ab7b7d849df6c002b0');
    expect(
      sealHash({
        tenantId: identity.tenantId,
        sealNo: '1',
        prevSealHash,
        sealedAt: '2027-01-04T18:00:00.000Z',
        headsHash,
      }),
    ).toBe('3bafef8449ae99298c8a7e58dc96e184cf53629b62026d39a934d17649ffb690');
  });
});

describe('ChainVerifier', () => {
  const codes = (entries: ChainEntry[], head: ChainEntry = second) => {
    const verifier = new ChainVerifier({ chainId: identity.chainId, genesis });
    const found = entries.flatMap((e) => verifier.check(e));
    return [...found, ...verifier.finish({ ...head, chainId: identity.chainId })].map(
      (f) => `${f.sequenceNo} ${f.code}`,
    );
  };
  it('accepts an intact chain', () => expect(codes([first, second])).toEqual([]));
  it('names a changed text', () => {
    const forged = { ...first, canonicalText: first.canonicalText.replace('21438', '11438') };
    expect(codes([forged, second])).toEqual(['1 PAYLOAD_MISMATCH']);
  });
  it('names a change whose own hashes were recomputed', () => {
    const canonicalText = first.canonicalText.replace('21438', '11438');
    const forged = nextEntry(
      { chainId: identity.chainId, sequenceNo: '0', recordHash: genesis },
      { ...first, payload: JSON.parse(canonicalText) as never },
    );
    expect(codes([forged, second])).toEqual(['2 PREV_MISMATCH']);
  });
  it('names a removed, repeated or cut entry', () => {
    expect(codes([second])).toEqual(['2 SEQ_GAP', '2 PREV_MISMATCH']);
    expect(codes([first, first, second])).toEqual(['1 SEQ_DUP', '1 PREV_MISMATCH']);
    expect(codes([first])).toEqual(['2 HEAD_MISMATCH']);
  });
});

describe('ruleset hash', () => {
  const header = {
    code: 'DZ-2026',
    version: 1,
    legalReference: 'LF 2026',
    effectiveFrom: '2026-01-01',
    effectiveTo: '2026-12-31',
  };
  it('ignores row order and the end date, but not a rate', () => {
    const base = rulesetHash(header, DZ_2026);
    const shuffled = { ...DZ_2026, parameters: [...DZ_2026.parameters].reverse() };
    expect(rulesetHash({ ...header, effectiveTo: null }, shuffled)).toBe(base);
    expect(rulesetHash(header, withParameters(DZ_2026, { stamp_minimum: '6' }))).not.toBe(base);
  });
});

describe('toAmount', () => {
  it('writes 4 decimals, no negative zero, and refuses to round', () => {
    expect(toAmount('1250')).toBe('1250.0000');
    expect(toAmount(D('0').neg())).toBe('0.0000');
    expect(() => toAmount('1.00001')).toThrow('TOO_MANY_DECIMALS');
  });
});
