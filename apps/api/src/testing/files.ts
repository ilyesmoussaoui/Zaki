import type { Database } from '../platform/database/index.js';
import { createFiles, type ObjectStore } from '../platform/storage/index.js';

/** The real file service, with its bytes in memory instead of on a disk. */
export function memoryFiles(db: Database) {
  const kept = new Map<string, Buffer>();
  const store: ObjectStore = {
    put: async (key, bytes) => void kept.set(key, Buffer.from(bytes)),
    get: async (key) => kept.get(key) ?? null,
    delete: async (key) => void kept.delete(key),
    async *olderThan() {},
  };
  return createFiles({ db, store, takeSpace: async () => undefined });
}
