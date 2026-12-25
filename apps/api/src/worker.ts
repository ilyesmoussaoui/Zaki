import { createApp } from './app.js';
import { JobRunner } from './platform/jobs/index.js';
import { OutboxDispatcher } from './platform/outbox/index.js';
import { createRuntime, onShutdown } from './runtime.js';

const runtime = createRuntime();
const { config, db, log } = runtime;
const { modules } = createApp(runtime);
for (const module of modules) await module.start?.();
const outbox = new OutboxDispatcher(db, modules, log);
const jobs = new JobRunner(modules, log);
outbox.start();
jobs.start();
onShutdown(runtime, async () => {
  await Promise.all([outbox.stop(), jobs.stop()]);
  for (const module of [...modules].reverse()) await module.stop?.();
});
log.info({ role: config.role, version: config.version }, 'Worker ready');
