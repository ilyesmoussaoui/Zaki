import { createHash, randomInt } from 'node:crypto';

/** No 0, O, 1, I or L: read aloud over a phone and typed by hand. */
const LETTERS = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
const LENGTH = 10;
export const INVITATION_HOURS = 48;

export const newInvitationCode = (): string =>
  Array.from({ length: LENGTH }, () => LETTERS[randomInt(LETTERS.length)]).join('');

export const invitationHash = (tenantId: string, code: string): string =>
  createHash('sha256').update(`${tenantId}\n${code}`).digest('hex');

/** `V03`, then `V03B`, `V03C` for the phones that replace it: a series has one writer. */
export function nextDeviceCode(van: string, used: ReadonlySet<string>): string {
  if (!used.has(van)) return van;
  for (let n = 1; ; n += 1) {
    const letters = n < 26 ? String.fromCharCode(65 + n) : `X${n}`;
    if (!used.has(`${van}${letters}`)) return `${van}${letters}`;
  }
}

/** `V01`, `V02`… over the whole customer, because the code of a phone is unique there. */
export function nextVanCode(used: Iterable<string>): string {
  let last = 0;
  for (const code of used) last = Math.max(last, Number(/^V(\d{2,6})/.exec(code)?.[1] ?? 0));
  return `V${String(last + 1).padStart(2, '0')}`;
}
