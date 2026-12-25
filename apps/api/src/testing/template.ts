import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PERMISSIONS } from '@zaki/contracts';
import pg from 'pg';
import { syncReferenceData } from '../platform/database/reference-data.js';

const root = fileURLToPath(new URL('../../../../', import.meta.url));
const ROLES = ['owner', 'app', 'platform', 'readonly'] as const;
export type DatabaseRole = (typeof ROLES)[number];

/** A superuser on a throwaway PostgreSQL 18, for example `postgresql://postgres:ci@localhost:5432/postgres`. */
export function serverUrl(): URL {
  const value = process.env.TEST_DATABASE_URL;
  if (!value) {
    throw new Error(
      'Set TEST_DATABASE_URL to a superuser of a local PostgreSQL 18. The tests create and drop their own databases there.',
    );
  }
  const url = new URL(value);
  const local = ['localhost', '127.0.0.1', '[::1]', 'postgres'];
  if (!local.includes(url.hostname)) {
    throw new Error(`TEST_DATABASE_URL must point to a local server, not ${url.hostname}`);
  }
  return url;
}
const rolePassword = () => process.env.TEST_DATABASE_ROLE_PASSWORD ?? 'ci';

export function databaseUrl(name: string, role: DatabaseRole | 'superuser'): string {
  const url = serverUrl();
  url.pathname = `/${name}`;
  if (role !== 'superuser') {
    url.username = `zaki_${role}`;
    url.password = rolePassword();
  }
  return url.toString();
}

export async function withClient<T>(url: string, work: (client: pg.Client) => Promise<T>) {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

function sources() {
  const folder = `${root}prisma/migrations/`;
  const migrations = readdirSync(folder, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .map((name) => ({ name, sql: readFileSync(`${folder}${name}/migration.sql`, 'utf8') }));
  // The rights a new database gets, read from the script that production uses.
  const script = readFileSync(`${root}docker/postgres/init/01-roles.sh`, 'utf8');
  const sql = /<<'SQL'\n([\s\S]*?)\nSQL\n/.exec(script)?.[1];
  const start = sql?.indexOf('ALTER DATABASE') ?? -1;
  if (!sql || start < 0) throw new Error('01-roles.sh no longer has the expected layout');
  return { migrations, grants: sql.slice(start) };
}

/** Changes with every migration and permission, so an old template is never reused. */
export function templateName(): string {
  const hash = createHash('sha256')
    .update(JSON.stringify([sources(), PERMISSIONS]))
    .digest('hex');
  return `zaki_test_template_${hash.slice(0, 12)}`;
}

/** Applies all migrations once. Each suite then copies the result in a fraction of a second. */
export async function ensureTemplate(): Promise<void> {
  const name = templateName();
  const { migrations, grants } = sources();
  await withClient(serverUrl().toString(), async (server) => {
    // Two test runs may start together.
    await server.query('SELECT pg_advisory_lock(7201)');
    const exists = await server.query('SELECT 1 FROM pg_database WHERE datname = $1', [name]);
    if (exists.rowCount) return;
    for (const role of ROLES) {
      const known = await server.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [
        `zaki_${role}`,
      ]);
      if (known.rowCount) continue;
      await server.query(
        `CREATE ROLE zaki_${role} LOGIN PASSWORD ${pg.escapeLiteral(rolePassword())} NOSUPERUSER NOBYPASSRLS`,
      );
    }
    await server.query('ALTER ROLE zaki_readonly SET default_transaction_read_only = on');
    const draft = `${name}_draft`;
    await server.query(`DROP DATABASE IF EXISTS ${draft} WITH (FORCE)`);
    await server.query(`CREATE DATABASE ${draft} TEMPLATE template0`);
    await withClient(databaseUrl(draft, 'superuser'), (db) =>
      db.query(grants.replaceAll(':"db"', draft)),
    );
    await withClient(databaseUrl(draft, 'owner'), async (db) => {
      for (const migration of migrations) {
        try {
          await db.query(migration.sql);
        } catch (error) {
          throw new Error(`Migration ${migration.name} failed`, { cause: error });
        }
      }
      await syncReferenceData(db);
      await db.query('SELECT zaki_install_replication()');
    });
    // Renamed last, so a template that exists is always complete.
    await server.query(`ALTER DATABASE ${draft} RENAME TO ${name}`);
  });
}
