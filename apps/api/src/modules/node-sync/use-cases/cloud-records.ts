import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { AppError } from '../../../platform/kernel/index.js';
import { type Page } from '../domain/package-file.js';
import type { CloudDeps } from '../ports.js';
import { isSettled, readRows, replicatedTables } from '../repository.js';

const cursor = z.tuple([z.string(), z.string().nullable()]);

/**
 * The customer's records, table by table. They no longer change: the enrolment froze them. Only a
 * transaction that was already running could still add one, so the copy waits for its end.
 */
export async function nextPage(
  deps: Pick<CloudDeps, 'db'>,
  tenantId: string,
  after: string | null,
): Promise<{ page: Page; next: string } | null> {
  let [table, key]: [string, string | null] = ['', null];
  if (after !== null) {
    const parsed = cursor.safeParse(parseJson(after));
    if (!parsed.success) throw new AppError('request.invalid');
    [table, key] = parsed.data;
  }
  for (let wait = 0; ; wait += 1) {
    if (after !== null || (await deps.db.withTenant({ tenantId }, (tx) => isSettled(tx, tenantId))))
      break;
    if (wait === 20) throw new AppError('server.unavailable');
    await sleep(500);
  }
  return deps.db.withTenant(
    { tenantId },
    async (tx) => {
      for (const name of await replicatedTables(tx)) {
        if (name < table) continue;
        const found = await readRows(tx, tenantId, name, name === table ? key : null);
        if (found) {
          const next = JSON.stringify([name, found.lastKey]);
          return { page: { table: name, rows: found.rows }, next };
        }
      }
      return null;
    },
    { timeoutMs: 60_000 },
  );
}

export async function* allPages(
  deps: Pick<CloudDeps, 'db'>,
  tenantId: string,
): AsyncGenerator<Page> {
  for (let after: string | null = null; ;) {
    const found = await nextPage(deps, tenantId, after);
    if (!found) return;
    yield found.page;
    after = found.next;
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}
