import { randomUUID } from 'node:crypto';
import { mkdir, open, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/** Keeps bytes under a key. Knows nothing of tenants, rights or rows. */
export interface ObjectStore {
  put(key: string, bytes: Uint8Array): Promise<void>;
  /** Null when there is nothing under that key. */
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
  /** Keys last written before `before`, in groups that share their first segment. */
  olderThan(before: Date): AsyncIterable<{ readonly prefix: string; readonly keys: string[] }>;
}

const KEY = /^[0-9a-f-]{36}\/\d{4}-\d{2}\/[0-9a-f-]{36}$/;
const isMissing = (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';

/** `<root>/<tenant>/<year-month>/<random>`. The user's file name never reaches the disk. */
export function diskStore(root: string): ObjectStore {
  const pathOf = (key: string) => {
    if (!KEY.test(key)) throw new Error('Not a storage key');
    return join(root, key);
  };
  return {
    async put(key, bytes) {
      const path = pathOf(key);
      await mkdir(dirname(path), { recursive: true });
      const draft = `${path}.${randomUUID()}.part`;
      const file = await open(draft, 'wx', 0o640);
      try {
        await file.writeFile(bytes);
        await file.sync();
      } finally {
        await file.close();
      }
      // Renamed last, so a power cut never leaves half a file under its final name.
      await rename(draft, path);
    },
    async get(key) {
      return readFile(pathOf(key)).catch((error: unknown) => {
        if (isMissing(error)) return null;
        throw error;
      });
    },
    async delete(key) {
      await rm(pathOf(key), { force: true });
    },
    async *olderThan(before) {
      const tenants = await readdir(root).catch((error: unknown) => {
        if (isMissing(error)) return [];
        throw error;
      });
      for (const prefix of tenants) {
        const entries = await readdir(join(root, prefix), { recursive: true }).catch(() => []);
        const keys: string[] = [];
        for (const entry of entries) {
          const info = await stat(join(root, prefix, entry)).catch(() => null);
          if (!info?.isFile() || info.mtime >= before) continue;
          if (entry.endsWith('.part')) await rm(join(root, prefix, entry), { force: true });
          else if (KEY.test(`${prefix}/${entry}`)) keys.push(`${prefix}/${entry}`);
        }
        if (keys.length > 0) yield { prefix, keys };
      }
    },
  };
}
