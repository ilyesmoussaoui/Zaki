import { DEVICE_HEADERS } from '@zaki/contracts';
import { sha256Hex } from '@zaki/fiscal-engine';
import type { NodeIdentity } from './envelope.js';
import { verifySignature, type Signer } from './keys.js';

/** A device signs each request instead of holding a password or a cookie. */
export interface DeviceRequest extends NodeIdentity {
  readonly method: string;
  /** Path and query string, exactly as sent. */
  readonly path: string;
  /** The body as text, empty when there is none. */
  readonly body: string;
  /** ISO 8601 with milliseconds. */
  readonly time: string;
  /** Random, used once. */
  readonly nonce: string;
}

/** How far a request's time may be from the server's, either way. */
export const REQUEST_WINDOW_MS = 5 * 60 * 1000;

export const requestText = (r: DeviceRequest): string =>
  [
    'ZAKI-REQUEST-1',
    r.method,
    r.path,
    sha256Hex(r.body),
    r.tenantId,
    r.nodeId,
    r.time,
    r.nonce,
  ].join('\n');

export async function signRequest(
  request: DeviceRequest,
  signer: Signer,
): Promise<Record<string, string>> {
  return {
    [DEVICE_HEADERS.tenant]: request.tenantId,
    [DEVICE_HEADERS.node]: request.nodeId,
    [DEVICE_HEADERS.time]: request.time,
    [DEVICE_HEADERS.nonce]: request.nonce,
    [DEVICE_HEADERS.signature]: await signer.sign(requestText(request)),
  };
}

export const isRequestSigned = (
  request: DeviceRequest,
  signature: string,
  publicKey: string,
): Promise<boolean> => verifySignature(requestText(request), signature, publicKey);
