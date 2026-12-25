import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import pg from 'pg';
import { databaseOwnerUrl } from './platform/config/index.js';
import { syncReferenceData } from './platform/database/reference-data.js';

/** Applies pending migrations as zaki_owner. Runs to completion before the API starts. */
const require = createRequire(import.meta.url);
const manifest = require.resolve('prisma/package.json');
const { bin } = require(manifest) as { bin: { prisma: string } };
const { status, error } = spawnSync(
  process.execPath,
  [join(dirname(manifest), bin.prisma), 'migrate', 'deploy'],
  {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_MIGRATION_URL: databaseOwnerUrl(), CHECKPOINT_DISABLE: '1' },
  },
);
if (error) throw error;
if (status !== 0) process.exit(status ?? 1);

const client = new pg.Client({ connectionString: databaseOwnerUrl() });
await client.connect();
try {
  await syncReferenceData(client);
  // Tables added by this release join the replication of on-premise customers.
  await client.query('SELECT zaki_install_replication()');
} finally {
  await client.end();
}
