import { createHmac } from 'node:crypto';
import { lookup as resolve } from 'node:dns/promises';
import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { BlockList, isIP, type LookupFunction } from 'node:net';
import { NotDelivered, TIMEOUT_MS, type Message } from './channel.js';

/** Addresses that lead into a private network, ours first of all. */
const closed = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 3],
] as const) {
  closed.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 96],
  ['64:ff9b::', 96],
  ['100::', 64],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  closed.addSubnet(network, prefix, 'ipv6');
}
export const isPrivate = (ip: string): boolean => {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip)?.[1];
  if (mapped) return closed.check(mapped, 'ipv4');
  return isIP(ip) === 0 || closed.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');
};

const hostOf = (url: URL) => url.hostname.replace(/^\[|\]$/g, '');
async function addressesOf(host: string): Promise<{ address: string; family: number }[]> {
  if (isIP(host)) return [{ address: host, family: isIP(host) }];
  return resolve(host, { all: true });
}

/** Whether alerts may go there. The cloud calls public `https` addresses only. */
export async function isAllowed(address: string, privateAddresses: boolean): Promise<boolean> {
  const url = new URL(address);
  if (url.username || url.password) return false;
  if (privateAddresses) return true;
  if (url.protocol !== 'https:') return false;
  try {
    const found = await addressesOf(hostOf(url));
    return found.length > 0 && !found.some((entry) => isPrivate(entry.address));
  } catch {
    return false;
  }
}

export const signatureOf = (secret: string, timestamp: string, body: string): string =>
  createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex');

/**
 * Redirects are not followed. The name is resolved here, and the connection goes to the very
 * address that was checked, so a name cannot change its answer between the two.
 */
export async function sendWebhook(
  target: { readonly url: string; readonly secret: string; readonly privateAddresses: boolean },
  message: Message,
  now: Date,
): Promise<void> {
  const url = new URL(target.url);
  if (!(await isAllowed(target.url, target.privateAddresses))) {
    throw new NotDelivered('REFUSED', 'The address leads into a private network', true);
  }
  const [address] = await addressesOf(hostOf(url)).catch(() => []);
  if (!address || (!target.privateAddresses && isPrivate(address.address))) {
    throw new NotDelivered('UNREACHABLE', 'The name of the server is unknown');
  }
  const pinned: LookupFunction = (_, options, done) => {
    if (options.all) done(null, [address]);
    else done(null, address.address, address.family);
  };
  const body = JSON.stringify({
    id: message.id,
    company: message.company,
    ...message.alert,
    text: message.text,
  });
  const timestamp = String(Math.floor(now.getTime() / 1000));
  const status = await new Promise<number>((done, fail) => {
    const request = (url.protocol === 'https:' ? https : http)(
      url,
      {
        method: 'POST',
        lookup: pinned,
        agent: false,
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: {
          'content-type': 'application/json; charset=utf-8',
          'content-length': Buffer.byteLength(body),
          'user-agent': 'Zaki',
          'x-zaki-timestamp': timestamp,
          'x-zaki-signature': signatureOf(target.secret, timestamp, body),
        },
      },
      (response) => {
        // The answer's content is of no use, and could be endless.
        response.destroy();
        done(response.statusCode ?? 0);
      },
    );
    request.on('error', () =>
      fail(new NotDelivered('UNREACHABLE', 'The server did not answer in time')),
    );
    request.end(body);
  });
  if (status >= 200 && status < 300) return;
  throw new NotDelivered(
    status >= 500 || status === 429 ? 'UNREACHABLE' : 'REFUSED',
    `The server answered ${status}`,
    status === 410,
  );
}
