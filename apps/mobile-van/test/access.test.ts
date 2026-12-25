import { vanSync } from '@zaki/contracts';
import { afterEach, expect, it, vi } from 'vitest';
import { createSignedClient } from '../src/sync/client.js';
import { checkPin, hashPin, isWeakPin } from '../src/sync/pin.js';
import { phone } from './kit.js';

afterEach(() => {
  vi.unstubAllGlobals();
});

it('knows the PIN without keeping it', async () => {
  const stored = await hashPin('482193');
  expect(JSON.stringify(stored)).not.toContain('482193');
  expect(await checkPin('482193', stored)).toBe(true);
  expect(await checkPin('482194', stored)).toBe(false);
  expect((await hashPin('482193')).hash).not.toBe(stored.hash);
  expect(['111111', '123456', '654321', '482193'].map(isWeakPin)).toEqual([
    true,
    true,
    true,
    false,
  ]);
});

async function client(answer: (headers: Headers) => Response) {
  const p = await phone();
  const calls: Headers[] = [];
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    const headers = new Headers(init.headers);
    calls.push(headers);
    return answer(headers);
  });
  let now = Date.parse('2020-01-01T00:00:00.000Z');
  const call = createSignedClient({
    who: p.who,
    signer: p.signer,
    now: () => now,
    onServerTime: (time) => (now = Date.parse(time)),
  });
  return { calls, pull: () => call(vanSync.tour, { known: {} }) };
}

it('works on a phone whose clock is wrong', async () => {
  const serverTime = '2027-01-04T07:00:00.000Z';
  const { calls, pull } = await client((headers) =>
    [...headers.values()].includes(serverTime)
      ? Response.json({ sections: [], serverTime })
      : Response.json(
          {
            type: 'urn:zaki:problem:device.clock_skew',
            status: 401,
            code: 'device.clock_skew',
            params: { serverTime },
            requestId: 'r',
          },
          { status: 401 },
        ),
  );
  expect(await pull()).toEqual({ ok: true, value: { sections: [], serverTime } });
  expect(calls).toHaveLength(2);
});

it('takes the page of a hotel Wi-Fi for no network, not for the office', async () => {
  const { pull } = await client(() => new Response('<html>Bienvenue</html>', { status: 200 }));
  expect(await pull()).toEqual({ ok: false, problem: null });
  const other = await client(() => Response.json({ hello: 1 }));
  expect(await other.pull()).toEqual({ ok: false, problem: null });
});
