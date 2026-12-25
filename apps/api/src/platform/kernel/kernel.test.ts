import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError, decodeCursor, encodeCursor, fiscalDateOf } from './index.js';

describe('fiscalDateOf', () => {
  it('uses the calendar of Algiers', () => {
    expect(fiscalDateOf(new Date('2026-12-31T22:59:59Z'))).toBe('2026-12-31');
    expect(fiscalDateOf(new Date('2026-12-31T23:00:00Z'))).toBe('2027-01-01');
  });
});
describe('cursors', () => {
  const schema = z.tuple([z.string(), z.uuid()]);
  it('come back as they were', () => {
    const key = ['Épicerie', '01980000-0000-7000-8000-000000000001'];
    expect(decodeCursor(schema, encodeCursor(key))).toEqual(key);
  });
  it('are refused when changed', () => {
    for (const bad of ['', '%%%', encodeCursor(['a']), encodeCursor({ $gt: 1 })]) {
      expect(() => decodeCursor(schema, bad)).toThrow(AppError);
    }
  });
});
