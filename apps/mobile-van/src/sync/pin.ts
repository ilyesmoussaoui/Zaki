import { fromBase64Url, toBase64Url, utf8 } from '@zaki/sync-protocol';

/**
 * Keeps a found phone from selling. The records themselves are protected by the device's key,
 * which cannot leave the phone, and by the office, which can withdraw the device.
 */
const ROUNDS = 310_000;

async function derive(pin: string, salt: Uint8Array<ArrayBuffer>): Promise<string> {
  const key = await crypto.subtle.importKey('raw', utf8(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ROUNDS },
    key,
    256,
  );
  return toBase64Url(new Uint8Array(bits));
}

export async function hashPin(pin: string): Promise<{ salt: string; hash: string }> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  return { salt: toBase64Url(salt), hash: await derive(pin, salt) };
}

export async function checkPin(
  pin: string,
  stored: { readonly salt: string; readonly hash: string },
): Promise<boolean> {
  const salt = fromBase64Url(stored.salt);
  return salt !== null && (await derive(pin, new Uint8Array(salt))) === stored.hash;
}

export const PIN_LENGTH = 6;
/** Same rule as the office: not one digit repeated, not a plain run. */
export const isWeakPin = (pin: string): boolean => {
  const steps = new Set([...pin].slice(1).map((d, i) => Number(d) - Number(pin[i])));
  return steps.size === 1 && [0, 1, -1].includes([...steps][0] ?? 0);
};
