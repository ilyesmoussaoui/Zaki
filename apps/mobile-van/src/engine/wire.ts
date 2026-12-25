import type { CanonicalValue } from '@zaki/fiscal-engine';

/**
 * A record as it travels. Hashed text may not hold JSON numbers, so counts become digits, and
 * decimals become their text.
 */
export function toWire(value: unknown): CanonicalValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value;
  if (typeof value === 'number' || typeof value === 'bigint') return value.toString();
  if (Array.isArray(value)) return value.map(toWire);
  if (typeof value === 'object') {
    if (Object.getPrototypeOf(value) !== Object.prototype) return String(value);
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => [k, toWire(v)]),
    );
  }
  throw new TypeError(`Cannot travel: ${typeof value}`);
}
