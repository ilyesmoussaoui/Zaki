import { vanSync } from '@zaki/contracts';
import { createMockFetch, route } from '@zaki/ui/testing';
import { ownerRoutes } from './owner.js';
import { asUpdates, NODE, sampleDay, TENANT } from './day.js';

/**
 * `?reseau=non` cuts the network. The code and the company accept anything; the day starts at
 * the load check.
 */
export function installMock(): void {
  const params = new URLSearchParams(location.search);
  if (params.has('reseau')) sessionStorage.setItem('mock.offline', params.get('reseau') ?? '');
  const now = () => new Date().toISOString();
  const day = sampleDay({ date: now().slice(0, 10) });
  const answer = createMockFetch(
    [
      route(vanSync.enrol, () => ({
        tenantId: TENANT,
        nodeId: NODE,
        code: 'V03',
        companyName: day.company.legalName,
        serverTime: now(),
      })),
      route(vanSync.tour, ({ body }) => ({
        sections: asUpdates(day).filter((s) => body.known[s.name] !== s.hash),
        serverTime: now(),
      })),
      route(vanSync.envelopes, ({ body }) => ({
        acknowledged: body.envelopes.at(-1)?.nodeSeq ?? '0',
        status: 'OK' as const,
        quarantine: null,
        serverTime: now(),
      })),
      ...ownerRoutes(() => params.get('proprietaire') === 'ferme'),
    ],
    { delayMs: 150 },
  );
  const real = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input, location.href);
    if (!/^\/(sync|api)\//.test(url.pathname)) return real(input, init);
    return sessionStorage.getItem('mock.offline') === 'non'
      ? Promise.reject(new TypeError('Offline'))
      : answer(input, init);
  };
}
