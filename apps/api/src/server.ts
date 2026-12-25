import { createApp, createSetupSite, type Site } from './app.js';
import { openInstallation, nodeFolder } from './modules/node-sync/index.js';
import { buildServer } from './platform/http/index.js';
import { createRuntime, onShutdown } from './runtime.js';

const runtime = createRuntime();
const { config, db, cache, log } = runtime;

let stopSite: () => Promise<void> = async () => undefined;
async function serve({ modules, sessions, snapshots }: Site): Promise<void> {
  const server = await buildServer({ config, db, cache, sessions, snapshots, modules });
  for (const module of modules) await module.start?.();
  stopSite = async () => {
    await server.close();
    for (const module of [...modules].reverse()) await module.stop?.();
  };
  await server.listen({ host: config.host, port: config.port });
}

/** A customer's server first shows its activation screen, then becomes the application. */
async function open(): Promise<void> {
  if (config.role === 'cloud') return serve(createApp(runtime));
  const found = await openInstallation({ db, folder: nodeFolder(config.nodeStatePath) });
  if (found.state === 'READY') return serve(createApp({ ...runtime, server: found.identity }));
  log.info({ state: found.state }, 'Waiting for the activation');
  await serve(
    createSetupSite(runtime, {
      state: found.state,
      onError: (err) => log.error({ err }, 'Activation failed'),
      onActivated: () => {
        log.info('Activated');
        // The screen reads the last step before the address changes hands.
        setTimeout(() => {
          stopSite()
            .then(open)
            .catch((err: unknown) => {
              log.error({ err }, 'The application did not start');
              process.exit(1);
            });
        }, 2000);
      },
    }),
  );
}

onShutdown(runtime, () => stopSite());
await open();
log.info({ role: config.role, version: config.version }, 'API ready');
