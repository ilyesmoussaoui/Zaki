import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

/** docs/spec/fiscal-dz.md, section 3. JSON numbers are forbidden on purpose. */
export type CanonicalValue =
  string | boolean | null | readonly CanonicalValue[] | { readonly [key: string]: CanonicalValue };

export class CanonicalError extends Error {}

function write(value: unknown, path: string): string {
  if (value === null) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') {
    if (!value.isWellFormed()) throw new CanonicalError(`${path}: unpaired surrogate`);
    return JSON.stringify(value.normalize('NFC'));
  }
  if (Array.isArray(value)) {
    return `[${Array.from(value, (v, i) => write(v, `${path}[${i}]`)).join(',')}]`;
  }
  if (typeof value === 'object') {
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new CanonicalError(`${path}: only plain objects are allowed`);
    }
    const entries = Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, v]) => {
        if (!/^[\x20-\x7e]+$/.test(key)) throw new CanonicalError(`${path}: key is not ASCII`);
        return `${JSON.stringify(key)}:${write(v, `${path}.${key}`)}`;
      });
    return `{${entries.join(',')}}`;
  }
  // Numbers would lose digits, and undefined would silently drop a key.
  throw new CanonicalError(`${path}: ${typeof value} is not allowed`);
}

export const canonicalize = (value: CanonicalValue): string => write(value, '$');

export const sha256Hex = (text: string): string => bytesToHex(sha256(utf8ToBytes(text)));
