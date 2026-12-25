import { nodes, type platform, type ResponseOf } from '@zaki/contracts';
import { route } from '@zaki/ui/testing';

type CustomerServer = ResponseOf<typeof nodes.servers.list>['items'][number];
interface RecordLike {
  readonly tenant: Pick<platform.Tenant, 'nodes'>;
}

const at = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();
const DAY = 24 * 60;
let counter = 500;
const uuid = () => `01950000-0000-7000-8000-${String(counter++).padStart(12, '0')}`;

/** One server in service for each customer who has one, with what it last said of itself. */
export function serverRoutes(recordOf: (id: string) => RecordLike) {
  const known = new Map<string, CustomerServer[]>();
  const serversOf = (tenantId: string): CustomerServer[] => {
    const found = known.get(tenantId);
    if (found) return found;
    const list = recordOf(tenantId)
      .tenant.nodes.filter((node) => node.kind === 'LOCAL_SERVER')
      .map((node): CustomerServer => ({
        id: node.id,
        code: node.code,
        name: node.name,
        status: 'ACTIVE',
        replacesId: null,
        codeExpiresAt: null,
        activatedAt: at(-41 * DAY),
        lastContactAt: at(-1),
        receivedBatches: '18204',
        licenseExpiresAt: at(62 * DAY),
        report: {
          version: '1.0.0',
          waitingChanges: 12,
          waitingFiles: 0,
          diskFreeBytes: 212e9,
          databaseBytes: 3.4e9,
          backup: { at: at(-9 * 60), sizeBytes: 480e6, failed: false },
          problem: null,
        },
      }));
    known.set(tenantId, list);
    return list;
  };
  const code = () => ({ code: '7K2M-90QX-4BTV-R3HF', expiresAt: at(7 * DAY) });
  const file = (name: string) => ({
    name,
    mimeType: nodes.SERVER_FILE_TYPE,
    bytes: new Uint8Array(),
  });
  return [
    route(nodes.servers.list, ({ params }) => ({ items: serversOf(params.id) })),
    route(nodes.servers.register, ({ params, body }) => {
      const list = serversOf(params.id);
      const created: CustomerServer = {
        id: uuid(),
        code: `S${String(list.length + 2)}`,
        name: body.name,
        status: 'PENDING',
        replacesId: list.find((server) => server.status === 'ACTIVE')?.id ?? null,
        codeExpiresAt: at(7 * DAY),
        activatedAt: null,
        lastContactAt: null,
        receivedBatches: '0',
        licenseExpiresAt: null,
        report: null,
      };
      list.unshift(created);
      return { ...created, activation: code() };
    }),
    route(nodes.servers.renewCode, ({ params }) => {
      const server = serversOf(params.id).find((item) => item.id === params.serverId);
      if (!server) throw new Error('No such sample server');
      return { ...server, activation: code() };
    }),
    route(nodes.servers.activationFile, () => file('zaki-activation-S2.zaki')),
    route(nodes.servers.updateFile, () => file('zaki-mise-a-jour-S2.zaki')),
  ];
}
