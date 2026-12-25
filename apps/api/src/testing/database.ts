import { randomBytes } from 'node:crypto';
import { escapeIdentifier, Pool } from 'pg';
import { createDatabase, type Database } from '../platform/database/index.js';
import { databaseUrl, serverUrl, templateName, withClient, type DatabaseRole } from './template.js';

export interface TestDatabase {
  /** What the application uses, with the three real roles. */
  readonly db: Database;
  readonly url: (role: DatabaseRole | 'superuser') => string;
  /** Superuser: sees every tenant and skips every policy. For fixtures and assertions. */
  sql<T extends object = Record<string, unknown>>(text: string, values?: unknown[]): Promise<T[]>;
  /** Inserts one row and returns it. Column names as in the database. */
  insert(table: string, row: Record<string, unknown>): Promise<Record<string, unknown>>;
  close(): Promise<void>;
}

/** A migrated database for one test file. Call it in `beforeAll`, and `close` in `afterAll`. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const name = `zaki_test_${process.pid}_${randomBytes(5).toString('hex')}`;
  const onServer = (text: string) =>
    withClient(serverUrl().toString(), async (client) => void (await client.query(text)));
  await onServer(`CREATE DATABASE ${name} TEMPLATE ${templateName()}`);
  const url: TestDatabase['url'] = (role) => databaseUrl(name, role);
  // The settings of a database are not copied with it.
  await withClient(url('superuser'), (client) =>
    client.query(
      `ALTER DATABASE ${name} OWNER TO zaki_owner;
       REVOKE ALL ON DATABASE ${name} FROM PUBLIC;
       GRANT CONNECT ON DATABASE ${name} TO zaki_app, zaki_platform, zaki_readonly`,
    ),
  );
  const pool = new Pool({ connectionString: url('superuser'), max: 3 });
  const db = createDatabase({
    app: url('app'),
    platform: url('platform'),
    readonly: url('readonly'),
    poolSize: 5,
  });
  const sql: TestDatabase['sql'] = async (text, values) =>
    (await pool.query(text, values)).rows as never;
  return {
    db,
    url,
    sql,
    async insert(table, row) {
      const columns = Object.keys(row).map((c) => escapeIdentifier(c));
      const places = columns.map((_, i) => `$${i + 1}`);
      const [created] = await sql(
        `INSERT INTO ${escapeIdentifier(table)} (${columns.join(', ')}) VALUES (${places.join(', ')}) RETURNING *`,
        Object.values(row),
      );
      if (!created) throw new Error(`Nothing was inserted into ${table}`);
      return created;
    },
    async close() {
      await Promise.all([db.close(), pool.end()]);
      await onServer(`DROP DATABASE ${name} WITH (FORCE)`);
    },
  };
}
