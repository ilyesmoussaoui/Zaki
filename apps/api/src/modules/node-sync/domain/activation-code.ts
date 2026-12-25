import { createHash, randomBytes } from 'node:crypto';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/** 80 random bits, so guessing is hopeless even without a limit. `7K2M-90QX-4BTV-R3HF`. */
export function newActivationCode(): string {
  const letters = [...randomBytes(16)].map((byte) => ALPHABET[byte % 32]).join('');
  return letters.replace(/(.{4})(?=.)/g, '$1-');
}

/** What is stored. The code itself is only ever shown. */
export const codeHash = (code: string): string =>
  createHash('sha256').update(`ZAKI-ACTIVATION-1\n${code}`).digest('hex');
