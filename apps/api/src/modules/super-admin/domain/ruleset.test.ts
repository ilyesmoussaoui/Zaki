import { describe, expect, it } from 'vitest';
import { canonicalize, sha256Hex } from '@zaki/fiscal-engine';
import { rulesetFixture, withParameter } from './fixtures.js';
import {
  compareRulesets,
  planPublication,
  rulesetPayload,
  stampDuty,
  validateRuleset,
} from './ruleset.js';

const errors = (content: ReturnType<typeof rulesetFixture>) =>
  validateRuleset(content)
    .filter((i) => i.severity === 'ERROR')
    .map((i) => `${i.path}:${i.code}`);

describe('ruleset hash', () => {
  const header = {
    code: 'DZ-2026',
    version: 1,
    legalReference: 'LF 2026',
    effectiveFrom: '2026-01-01',
    effectiveTo: '2026-12-31',
  };
  const hash = (h = header, c = rulesetFixture()) => sha256Hex(canonicalize(rulesetPayload(h, c)));

  it('ignores row order, number formatting and the end date', () => {
    const base = rulesetFixture();
    const shuffled = rulesetFixture({
      parameters: [...base.parameters].reverse(),
      stampBrackets: [...base.stampBrackets].reverse(),
      tvaRates: base.tvaRates.map((r) => ({ ...r, rate: `${r.rate}.00` })),
    });
    expect(hash({ ...header, effectiveTo: '2026-06-30' }, shuffled)).toBe(hash());
  });

  it('changes with any rate, the version and the legal reference', () => {
    const capped = withParameter(rulesetFixture(), 'stamp_maximum', { valueNumeric: '10000' });
    const all = [
      hash(),
      hash(header, capped),
      hash({ ...header, version: 2 }),
      hash({ ...header, legalReference: 'x' }),
    ];
    expect(new Set(all).size).toBe(4);
  });
});

describe('validateRuleset', () => {
  it('accepts a complete ruleset', () => {
    expect(errors(rulesetFixture())).toEqual([]);
  });

  it('finds gaps, overlaps and closed ends in brackets', () => {
    const stampBrackets = [
      { lowerExclusive: '300', upperInclusive: '30000', dutyPerTranche: '1' },
      { lowerExclusive: '30001', upperInclusive: '100000', dutyPerTranche: '1.5' },
    ];
    expect(errors(rulesetFixture({ stampBrackets }))).toEqual([
      'stampBrackets.1:bracket_gap',
      'stampBrackets.1:last_bracket_closed',
    ]);
  });

  it('ties the first stamp bracket to the exempt amount', () => {
    const content = withParameter(rulesetFixture(), 'stamp_exempt_up_to', { valueNumeric: '500' });
    expect(errors(content)).toEqual(['stampBrackets.0:bracket_gap']);
  });

  it('finds missing, mistyped and repeated entries', () => {
    const base = rulesetFixture();
    expect(errors({ ...base, parameters: base.parameters.slice(1) })).toContain(
      'parameters.stamp_exempt_up_to:missing',
    );
    expect(errors(withParameter(base, 'irg_smoothing_factor', { valueText: '2.68' }))).toEqual([
      'parameters.irg_smoothing_factor:wrong_type',
    ]);
    expect(
      errors({ ...base, paymentModes: [...base.paymentModes, base.paymentModes[0]!] }),
    ).toEqual(['paymentModes.CASH:duplicate']);
  });

  it('refuses a non-cash mode without a reference and an exempt code with a rate', () => {
    const base = rulesetFixture();
    const content = {
      ...base,
      paymentModes: base.paymentModes.map((m) =>
        m.mode === 'CHECK' ? { ...m, requiresReference: false } : m,
      ),
      tvaRates: base.tvaRates.map((r) => (r.code === 'EXO' ? { ...r, rate: '9' } : r)),
    };
    expect(errors(content)).toEqual([
      'tvaRates.EXO:exempt_rate_mismatch',
      'paymentModes.CHECK:reference_required',
    ]);
  });

  it('warns about figures whose source is not confirmed', () => {
    const content = withParameter(rulesetFixture(), 'snmg_monthly', { confidence: 'B' });
    expect(validateRuleset(content)).toContainEqual({
      severity: 'WARNING',
      path: 'parameters.snmg_monthly',
      code: 'unconfirmed_source',
      params: { confidence: 'B' },
    });
  });
});

describe('compareRulesets', () => {
  it('lists only what changes, with stable amounts', () => {
    const before = rulesetFixture();
    const after = withParameter(before, 'stamp_maximum', { valueNumeric: '10000' });
    expect(compareRulesets(before, before)).toEqual([]);
    expect(compareRulesets(before, after)).toEqual([
      { path: 'parameters.stamp_maximum.valueNumeric', before: null, after: '10000.0000' },
    ]);
  });
});

describe('stampDuty', () => {
  const current = rulesetFixture();
  const draft2027 = withParameter(current, 'stamp_maximum', { valueNumeric: '10000' });

  // fiscal-dz.md, section 6.3
  it.each([
    ['300.00', '0.0000', '0.0000'],
    ['300.01', '5.0000', '5.0000'],
    ['500.00', '5.0000', '5.0000'],
    ['500.01', '6.0000', '6.0000'],
    ['1001.00', '11.0000', '11.0000'],
    ['30000.00', '300.0000', '300.0000'],
    ['30000.01', '451.5000', '451.5000'],
    ['100000.00', '1500.0000', '1500.0000'],
    ['100000.01', '2002.0000', '2002.0000'],
    ['499900.01', '10000.0000', '10000.0000'],
    ['500000.01', '10002.0000', '10000.0000'],
    ['1190000.00', '23800.0000', '10000.0000'],
  ])('%s DA gives %s without a cap and %s with it', (received, uncapped, capped) => {
    expect(stampDuty(current, received)).toBe(uncapped);
    expect(stampDuty(draft2027, received)).toBe(capped);
  });

  it('supports the slice-by-slice reading', () => {
    const marginal = withParameter(current, 'stamp_method', { valueText: 'MARGINAL' });
    expect(stampDuty(marginal, '30000.01')).toBe('301.5000');
    expect(stampDuty(marginal, '100000.01')).toBe('1352.0000');
  });
});

describe('planPublication', () => {
  const p2026 = {
    id: 'a',
    code: 'DZ-2026',
    effectiveFrom: '2026-01-01',
    effectiveTo: '2026-12-31',
  };
  const open = { ...p2026, effectiveTo: null };
  const d2027 = { code: 'DZ-2027', effectiveFrom: '2027-01-01', effectiveTo: null };

  it('needs nothing when the periods only touch', () => {
    expect(planPublication(d2027, [p2026])).toEqual({ ok: true, steps: [] });
  });
  it('closes an open predecessor the day before', () => {
    expect(planPublication(d2027, [open])).toEqual({
      ok: true,
      steps: [{ kind: 'CLOSE', id: 'a', effectiveTo: '2026-12-31' }],
    });
  });
  it('shortens a dated ruleset for a law published in mid-year', () => {
    const midYear = { code: 'DZ-2026-LFC', effectiveFrom: '2026-07-15', effectiveTo: '2026-12-31' };
    expect(planPublication(midYear, [p2026])).toEqual({
      ok: true,
      steps: [{ kind: 'SHORTEN', id: 'a', effectiveTo: '2026-07-14' }],
    });
  });
  it('replaces an earlier version of the same law', () => {
    expect(planPublication(p2026, [p2026])).toEqual({
      ok: true,
      steps: [{ kind: 'SUPERSEDE', id: 'a' }],
    });
  });
  it('refuses to leave days without a ruleset or to cover a later one', () => {
    const short = { code: 'DZ-2026', effectiveFrom: '2026-01-01', effectiveTo: '2026-06-30' };
    expect(planPublication(short, [p2026])).toMatchObject({ ok: false });
    const earlier = { code: 'DZ-X', effectiveFrom: '2025-06-01', effectiveTo: null };
    expect(planPublication(earlier, [p2026])).toMatchObject({ ok: false });
  });
});
