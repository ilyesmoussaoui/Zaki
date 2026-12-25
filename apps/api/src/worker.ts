import { setTimeout as sleep } from 'node:timers/promises';
import { createApp } from './app.js';
import { nodeFolder, openInstallation, type ServerIdentity } from './modules/node-sync/index.js';
import { JobRunner } from './platform/jobs/index.js';
import { OutboxDispatcher } from './platform/outbox/index.js';
import { createRuntime, onShutdown } from './runtime.js';

const runtime = createRuntime();
const { config, db, log } = runtime;

const waiting = new AbortController();
let stopWork: () => Promise<void> = async () => waiting.abort();
onShutdown(runtime, () => stopWork());

/** The web server activates a customer's server. The worker has nothing to do before that. */
async function activated(): Promise<ServerIdentity | null> {
  const folder = nodeFolder(config.nodeStatePath);
  while (!waiting.signal.aborted) {
    const found = await openInstallation({ db, folder });
    if (found.state === 'READY') return found.identity;
    await sleep(3000, undefined, { signal: waiting.signal }).catch(() => undefined);
  }
  return null;
}

async function work(server?: ServerIdentity): Promise<void> {
  const { modules } = createApp({ ...runtime, ...(server ? { server } : {}) });
  for (const module of modules) await module.start?.();
  const outbox = new OutboxDispatcher(db, modules, log);
  const jobs = new JobRunner(modules, log);
  outbox.start();
  jobs.start();
  stopWork = async () => {
    await Promise.all([outbox.stop(), jobs.stop()]);
    for (const module of [...modules].reverse()) await module.stop?.();
  };
  log.info({ role: config.role, version: config.version }, 'Worker ready');
}

if (config.role === 'cloud') await work();
else {
  const server = await activated();
  if (server) await work(server);
}
