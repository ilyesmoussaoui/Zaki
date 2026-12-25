import { DEVICE_HEADERS, instantMs, uuid } from '@zaki/contracts';
import { isRequestSigned, REQUEST_WINDOW_MS } from '@zaki/sync-protocol';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Cache } from '../cache/index.js';
import { AppError, type DeviceIdentity } from '../kernel/index.js';
import type { DeviceReader } from '../sync/index.js';

const headers = z.object({
  [DEVICE_HEADERS.tenant]: uuid,
  [DEVICE_HEADERS.node]: uuid,
  [DEVICE_HEADERS.time]: instantMs,
  [DEVICE_HEADERS.nonce]: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  [DEVICE_HEADERS.signature]: z.string().max(200),
});

/**
 * Checks the signature first, so an answer about the clock or a withdrawal goes only to the
 * device itself. Everything else is one and the same refusal.
 */
export async function authenticateDevice(
  { devices, cache }: { devices: DeviceReader; cache: Cache },
  req: FastifyRequest,
  body: string,
  now: Date,
): Promise<DeviceIdentity> {
  const refused = () => new AppError('device.unauthenticated');
  const parsed = headers.safeParse(req.headers);
  if (!parsed.success) throw refused();
  const tenantId = parsed.data[DEVICE_HEADERS.tenant].toLowerCase();
  const nodeId = parsed.data[DEVICE_HEADERS.node].toLowerCase();
  const time = parsed.data[DEVICE_HEADERS.time];
  const nonce = parsed.data[DEVICE_HEADERS.nonce];

  const device = await devices.read(tenantId, nodeId);
  if (!device) throw refused();
  const request = { tenantId, nodeId, method: req.method, path: req.url, body, time, nonce };
  if (!(await isRequestSigned(request, parsed.data[DEVICE_HEADERS.signature], device.publicKey))) {
    throw refused();
  }
  if (device.isRetired) throw new AppError('device.revoked');
  if (Math.abs(Date.parse(time) - now.getTime()) > REQUEST_WINDOW_MS) {
    throw new AppError('device.clock_skew', { params: { serverTime: now.toISOString() } });
  }
  // Twice the window: a request signed in the near future stays valid until the window's far end.
  const uses = await cache.increment(
    `device-nonce:${tenantId}:${nodeId}:${nonce}`,
    (2 * REQUEST_WINDOW_MS) / 1000,
  );
  if (uses > 1) throw refused();
  return {
    tenantId,
    nodeId,
    kind: device.kind,
    code: device.code,
    isQuarantined: device.isQuarantined,
  };
}
