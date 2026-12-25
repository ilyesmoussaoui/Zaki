import { createApp } from './app.js';
import { buildServer } from './platform/http/index.js';
import { createRuntime, onShutdown } from './runtime.js';

const runtime = createRuntime();
const { config, db, cache, log } = runtime;
const { modules, sessions, snapshots } = createApp(runtime);
const server = await buildServer({ config, db, cache, sessions, snapshots, modules });
for (const module of modules) await module.start?.();
onShutdown(runtime, async () => {
  await server.close();
  for (const module of [...modules].reverse()) await module.stop?.();
});
await server.listen({ host: config.host, port: config.port });
log.info({ role: config.role, version: config.version }, 'API ready');
