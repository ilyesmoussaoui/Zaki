import { nodes } from '@zaki/contracts';
import type { Cache } from '../../platform/cache/index.js';
import { AppError, route, type ApiModule, type RequestMeta } from '../../platform/kernel/index.js';
import { cloudLink } from './cloud-link.js';
import type { ActiveDeps, CloudDeps, SetupDeps } from './ports.js';
import { activationFile, updateFile } from './use-cases/cloud-files.js';
import { enrol } from './use-cases/cloud-enrol.js';
import { exchange, receiveBatch, receiveFile, sendFileContent } from './use-cases/cloud-receive.js';
import { nextPage } from './use-cases/cloud-records.js';
import { listServers, registerServer, renewCode } from './use-cases/cloud-register.js';
import {
  activateFromFile,
  activateOnline,
  enrolmentRequest,
  type Progress,
  type Step,
} from './use-cases/local-activate.js';
import { createSync, importUpdate } from './use-cases/local-sync.js';
import { readSync } from './use-cases/read-sync.js';
import { pageLine } from './domain/package-file.js';

export { createBundleSigner } from './domain/bundle.js';
export { nodeFolder, type NodeFolder } from './node-folder.js';
export type {
  ActiveDeps,
  CloudDeps,
  LocalDeps,
  ServerIdentity,
  SetupDeps,
  TakeOver,
} from './ports.js';
export { openInstallation, type Installation } from './use-cases/local-open.js';

/** Codes have 80 random bits. The limit only protects the server from noise. */
const TRIES_PER_MINUTE = 10;
async function limitTries(cache: Cache, ctx: RequestMeta): Promise<void> {
  const tries = await cache.increment(`activation:${ctx.ip}`, 60);
  if (tries > TRIES_PER_MINUTE) throw new AppError('request.rate_limited');
}

/** Cloud: registers customers' servers and keeps a read-only copy of what they record. */
export function createCloudNodes(deps: CloudDeps): ApiModule {
  const { servers, serverLink, serverSync, installation } = nodes;
  return {
    name: 'node-sync',
    routes: [
      route(installation.status, async () => ({
        role: 'cloud' as const,
        state: 'READY' as const,
        version: deps.version,
        company: null,
        activation: null,
      })),
      route(servers.list, ({ params }) => listServers(deps, params.id)),
      route(servers.register, ({ params, body }, ctx) =>
        registerServer(deps, ctx, params.id, body),
      ),
      route(servers.renewCode, ({ params, body }, ctx) => renewCode(deps, ctx, params, body)),
      route(servers.activationFile, ({ body }, ctx) => activationFile(deps, ctx, body)),
      route(servers.updateFile, ({ params }, ctx) => updateFile(deps, ctx, params)),
      route(serverLink.enroll, async ({ body }, ctx) => {
        await limitTries(deps.cache, ctx);
        return { bundle: (await enrol(deps, body, ctx.now)).token };
      }),
      route(serverLink.records, async ({ query }, ctx) => {
        const found = await nextPage(deps, ctx.tenantId, query.after ?? null);
        return { page: found && pageLine(found.page), next: found?.next ?? null };
      }),
      route(serverLink.exchange, ({ body }, ctx) => exchange(deps, ctx, body)),
      route(serverLink.sendBatch, ({ body }, ctx) => receiveBatch(deps, ctx, body)),
      route(serverLink.sendFile, ({ params, body }, ctx) =>
        receiveFile(deps, ctx, params.id, body.content),
      ),
      route(serverLink.readFile, ({ params }, ctx) => sendFileContent(deps, ctx, params.id)),
      route(serverSync.read, async (_, ctx) => ({
        sync: await readSync({ db: deps.db, folder: null }, ctx),
      })),
    ],
  };
}

/** A customer's server that is activated. */
export function createServerNode(deps: ActiveDeps): ApiModule {
  const { installation, serverSync } = nodes;
  const sync = createSync(deps, cloudLink(deps));
  return {
    name: 'node-sync',
    routes: [
      route(installation.status, async () => {
        const { tenantId } = deps.identity;
        const tenant = await deps.db.withTenant({ tenantId }, (tx) =>
          tx.tenant.findUniqueOrThrow({ where: { id: tenantId } }),
        );
        return {
          role: 'local' as const,
          state: 'READY' as const,
          version: deps.version,
          company: { slug: tenant.slug, name: tenant.displayName },
          activation: null,
        };
      }),
      route(serverSync.read, async (_, ctx) => ({ sync: await readSync(deps, ctx) })),
      route(serverSync.importUpdate, ({ body }, ctx) => importUpdate(deps, body, ctx.now)),
    ],
    jobs: [{ name: 'node-sync.exchange', everySeconds: 5, run: (now) => sync.run(now) }],
  };
}

/** A customer's server that waits for its activation. Nothing else runs on it. */
export function createSetup(
  deps: SetupDeps & {
    readonly cache: Cache;
    readonly state: 'NEW' | 'RESTORED';
    readonly onActivated: () => void;
    readonly onError: (error: unknown) => void;
  },
): ApiModule {
  const { installation } = nodes;
  let current: { step: Step; rows: number } | null = null;
  let failure: string | null = null;
  let isRunning = false;

  /** Answers at once: loading a long history takes minutes, and the screen follows `status`. */
  const begin = (work: (progress: Progress) => Promise<void>): null => {
    if (isRunning) throw new AppError('node.activation_running');
    isRunning = true;
    failure = null;
    const state: { step: Step; rows: number } = { step: 'SIGN_IN', rows: 0 };
    current = state;
    work({
      step: (name) => void (state.step = name),
      rows: (count) => void (state.rows += count),
    })
      .then(deps.onActivated)
      .catch((error: unknown) => {
        failure = error instanceof AppError ? error.code : 'server.unexpected';
        deps.onError(error);
      })
      .finally(() => {
        isRunning = false;
      });
    return null;
  };
  return {
    name: 'node-sync',
    routes: [
      route(installation.status, async () => ({
        role: 'local' as const,
        state: deps.state,
        version: deps.version,
        company: null,
        activation: current && { ...current, error: failure },
      })),
      route(installation.activate, async ({ body }, ctx) => {
        await limitTries(deps.cache, ctx);
        return begin((progress) => activateOnline(deps, body.code, ctx.now, progress));
      }),
      route(installation.request, async ({ body }, ctx) => {
        const { request } = await enrolmentRequest(deps, body.code);
        return {
          name: `zaki-request-${ctx.fiscalDate}.zaki`,
          mimeType: nodes.SERVER_FILE_TYPE,
          bytes: Buffer.from(JSON.stringify(request, null, 2)),
        };
      }),
      route(installation.activateFromFile, async ({ body }, ctx) => {
        await limitTries(deps.cache, ctx);
        return begin((progress) => activateFromFile(deps, body, ctx.now, progress));
      }),
    ],
  };
}
