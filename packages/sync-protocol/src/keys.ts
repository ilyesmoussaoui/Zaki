import { verifyAsync } from '@noble/ed25519';
import { fromBase64Url, toBase64Url, utf8 } from './bytes.js';

/**
 * Signs with the device's private key. The browser keeps that key where scripts can use it but
 * never read it, so this package only ever sees the operation.
 */
export interface Signer {
  /** 32 raw bytes, base64url. */
  readonly publicKey: string;
  /** 64 raw bytes, base64url. */
  sign(text: string): Promise<string>;
}

/** Works with the WebCrypto of a browser and of Node. */
export async function webCryptoSigner(keys: CryptoKeyPair): Promise<Signer> {
  const publicKey = toBase64Url(
    new Uint8Array(await crypto.subtle.exportKey('raw', keys.publicKey)),
  );
  return {
    publicKey,
    sign: async (text) =>
      toBase64Url(
        new Uint8Array(await crypto.subtle.sign('Ed25519', keys.privateKey, utf8(text))),
      ),
  };
}

/** The private half cannot be exported, not even by our own code. */
export const createDeviceKeys = async (): Promise<CryptoKeyPair> =>
  (await crypto.subtle.generateKey('Ed25519', false, ['sign', 'verify'])) as CryptoKeyPair;

export async function verifySignature(
  text: string,
  signature: string,
  publicKey: string,
): Promise<boolean> {
  const [bytes, key] = [fromBase64Url(signature), fromBase64Url(publicKey)];
  if (bytes?.length !== 64 || key?.length !== 32) return false;
  try {
    // RFC 8032 rules: OpenSSL and noble then agree on every edge case.
    return await verifyAsync(bytes, utf8(text), key, { zip215: false });
  } catch {
    return false;
  }
}
