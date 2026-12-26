import { nodes, type ResponseOf } from '@zaki/contracts';
import { MockProblem, route } from '@zaki/ui/testing';
import type { MockArea } from './kit.js';

type Installation = ResponseOf<typeof nodes.installation.status>;

const COMPANY = { slug: 'tell-negoce', name: 'Tell Négoce' };
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

/**
 * `?server=new`, `restored`, `ready` or `offline` shows a customer's own server, and `copy` its
 * copy in the cloud. Without it, the company works in the cloud.
 */
export const server: MockArea = () => {
  let first: string | undefined;
  /** Read once, at the first call: the address loses it as soon as another page opens. */
  const kindOf = () =>
    (first ??= new URLSearchParams(globalThis.location?.search).get('server') ?? 'cloud');
  let begun = 0;
  const installation = (): Installation => {
    const kind = kindOf();
    const seconds = begun ? (Date.now() - begun) / 1000 : 0;
    const step = seconds < 2 ? 'SIGN_IN' : seconds < 4 ? 'COMPANY' : 'RECORDS';
    const waits = kind === 'new' || kind === 'restored';
    const isDone = begun > 0 && seconds > 12;
    return {
      role: kind === 'cloud' || kind === 'copy' ? 'cloud' : 'local',
      state: !waits || isDone ? 'READY' : kind === 'new' ? 'NEW' : 'RESTORED',
      version: '1.0.0',
      company: kind === 'cloud' || kind === 'copy' || (waits && !isDone) ? null : COMPANY,
      activation:
        begun && !isDone
          ? { step, rows: step === 'RECORDS' ? Math.round(seconds * 4210) : 0, error: null }
          : null,
    };
  };
  const begin = () => {
    begun = Date.now();
    return null;
  };
  return [
    route(nodes.installation.status, installation),
    route(nodes.installation.activate, ({ body }) => {
      if (body.code.startsWith('0000')) throw new MockProblem('node.code_invalid');
      return begin();
    }),
    route(nodes.installation.activateFromFile, begin),
    route(nodes.installation.request, () => ({
      name: 'demande.zaki',
      mimeType: 'application/octet-stream',
      bytes: new Uint8Array(),
    })),
    route(nodes.serverSync.read, () => {
      const kind = kindOf();
      if (kind === 'cloud') return { sync: null };
      const isOffline = kind === 'offline';
      return {
        sync: {
          side: kind === 'copy' ? ('COPY' as const) : ('SERVER' as const),
          state: isOffline ? ('OFFLINE' as const) : ('UP_TO_DATE' as const),
          server: { code: 'S2', name: 'Serveur du dépôt' },
          lastContactAt: ago(isOffline ? 340 : 1),
          waitingChanges: kind === 'copy' ? null : isOffline ? 128 : 0,
          waitingFiles: 0,
          problem: null,
          backup: { at: ago(700), sizeBytes: 48_200_000, failed: false },
        },
      };
    }),
    route(nodes.serverSync.importUpdate, () => ({ license: null })),
  ];
};
