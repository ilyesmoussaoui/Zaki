import { describe, expect, it } from 'vitest';
import { reportPeriodOf } from './period.js';

const days = (period: string, today: string) => {
  const { range, previous } = reportPeriodOf(period, today);
  return [range.from, range.to, previous.from, previous.to].join(' ');
};

describe('the days of a report', () => {
  it('compares a running month with the same days of the month before', () => {
    expect(days('2026-12', '2026-12-25')).toBe('2026-12-01 2026-12-25 2026-11-01 2026-11-25');
    expect(days('2026-03', '2026-03-30')).toBe('2026-03-01 2026-03-30 2026-02-01 2026-02-28');
    expect(days('2027-01', '2027-01-09')).toBe('2027-01-01 2027-01-09 2026-12-01 2026-12-09');
  });
  it('compares whole periods once they are over', () => {
    expect(days('2026-02', '2026-12-25')).toBe('2026-02-01 2026-02-28 2026-01-01 2026-01-31');
    expect(days('2026-12', '2026-12-31')).toBe('2026-12-01 2026-12-31 2026-11-01 2026-11-30');
    expect(days('2025', '2026-12-25')).toBe('2025-01-01 2025-12-31 2024-01-01 2024-12-31');
  });
  it('compares a running year with the same days of the year before', () => {
    expect(days('2026', '2026-12-25')).toBe('2026-01-01 2026-12-25 2025-01-01 2025-12-25');
    expect(days('2028', '2028-02-29')).toBe('2028-01-01 2028-02-29 2027-01-01 2027-02-28');
  });
});
