import { randomInt } from 'node:crypto';

export const PASSWORD_MIN = 10;
export const PASSWORD_MAX = 128;
export const PIN_PATTERN = /^\d{6}$/;

export type PasswordWeakness = 'too_short' | 'too_long' | 'contains_identity' | 'too_common';
export type PinWeakness = 'format' | 'too_simple';

/**
 * Length and blocklist only, as NIST SP 800-63B advises. Rules such as "one capital, one digit"
 * lead people to Password1! and a note on the screen.
 */
const COMMON = [
  '0123456789',
  '1234567890',
  '9876543210',
  'password',
  'motdepasse',
  'azertyuiop',
  'qwertyuiop',
  'administrateur',
  'administrator',
  'bienvenue',
  'algerie',
  'algeria',
  'changeme',
  'zakierp',
  'mouloudia',
  'letmein',
  'iloveyou',
];

/** The same password typed on two keyboards must give the same bytes. */
export function normalizeSecret(secret: string): string {
  return secret.normalize('NFKC');
}

export function passwordWeakness(
  password: string,
  identities: readonly string[],
): PasswordWeakness | null {
  const length = [...password].length;
  if (length < PASSWORD_MIN) return 'too_short';
  if (length > PASSWORD_MAX) return 'too_long';
  const folded = password.toLowerCase();
  if (identities.some((id) => id.length >= 4 && folded.includes(id.toLowerCase()))) {
    return 'contains_identity';
  }
  if (new Set(folded).size < 4) return 'too_common';
  // "motdepasse2027!" is still "motdepasse".
  const core = folded.replace(/[^\p{L}]/gu, '');
  if (COMMON.some((word) => core === word || folded === word || folded === word + word)) {
    return 'too_common';
  }
  return null;
}

export function pinWeakness(pin: string): PinWeakness | null {
  if (!PIN_PATTERN.test(pin)) return 'format';
  const digits = [...pin].map((d) => d.charCodeAt(0));
  const deltas = digits.slice(1).map((d, i) => d - (digits[i] ?? d));
  const constantStep = deltas.every((d) => d === deltas[0] && Math.abs(d) <= 1);
  const repeatedBlock = pin.slice(0, 3) === pin.slice(3) || /^(\d\d)\1\1$/.test(pin);
  return constantStep || repeatedBlock ? 'too_simple' : null;
}

/** No 0/O, 1/I/L: these secrets are read over the telephone. */
const READABLE = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

/** For example "K7QM-2XHD-9RTA-W4PE": 79 bits, more than enough for a secret that expires. */
export function temporaryPassword(): string {
  const groups = Array.from({ length: 4 }, () =>
    Array.from({ length: 4 }, () => READABLE.charAt(randomInt(READABLE.length))).join(''),
  );
  return groups.join('-');
}
