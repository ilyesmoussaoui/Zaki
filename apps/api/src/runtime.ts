import { pino, type Logger } from 'pino';
import { createRedisCache, type Cache } from './platform/cache/index.js';
import { loadConfig, type Config } from './platform/config/index.js';
import { createDatabase, type Database } from './platform/database/index.js';

/** Everything the server and the worker share. */
export interface Runtime {
  readonly config: Config;
  readonly log: Logger;
  readonly db: Database;
  readonly cache: Cache;
}

export function createRuntime(): Runtime {
  const config = loadConfig();
  const log = pino({ level: config.logLevel });
  return {
    config,
    log,
    db: createDatabase(config.database),
    cache: createRedisCache(config.redis, (err) => log.error({ err }, 'Redis')),
  };
}

/**
 * Runs `stop` once on SIGTERM or Ctrl-C, then lets the process end. Docker kills it after
 * `stop_grace_period`.
 */
export function onShutdown({ log, db, cache }: Runtime, stop: () => Promise<void>): void {
  let stopping = false;
  const end = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info({ signal }, 'Stopping');
    try {
      await stop();
      await Promise.all([db.close(), cache.close()]);
      log.info('Stopped');
    } catch (err) {
      log.error({ err }, 'Stopping failed');
      // Half stopped, it would answer nothing and ignore the next signal. Docker starts it again.
      process.exit(1);
    }
  };
  for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => void end(signal));
}
