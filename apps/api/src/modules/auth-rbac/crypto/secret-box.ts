import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const TAG_BYTES = 16;
const FORMAT = 'v1';

/** Encrypts a TOTP secret. `owner` is authenticated, so a copy in another row does not open. */
export function seal(key: Buffer, owner: string, plain: Buffer): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(owner));
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return `${FORMAT}.${Buffer.concat([iv, body, cipher.getAuthTag()]).toString('base64url')}`;
}

export function open(key: Buffer, owner: string, sealed: string): Buffer {
  const [format, data] = sealed.split('.');
  if (format !== FORMAT || data === undefined) throw new Error('Unknown sealed secret format.');
  const raw = Buffer.from(data, 'base64url');
  const end = raw.length - TAG_BYTES;
  const decipher = createDecipheriv(ALGORITHM, key, raw.subarray(0, IV_BYTES), {
    authTagLength: TAG_BYTES,
  });
  decipher.setAAD(Buffer.from(owner));
  decipher.setAuthTag(raw.subarray(end));
  return Buffer.concat([decipher.update(raw.subarray(IV_BYTES, end)), decipher.final()]);
}
