import { expect, it } from 'vitest';
import { homeOf } from '../src/day.js';

it('keeps the amounts to hand over once the office has received the tour', () => {
  const returned = { phase: 'RETURNED', tourId: 'a' } as const;
  expect(homeOf(returned, { id: 'a' })).toBe('RETURNED');
  expect(homeOf(returned, null)).toBe('RETURNED');
  expect(homeOf(returned, { id: 'b' })).toBe('LOAD');
  expect(homeOf(null, null)).toBe('NONE');
});
