import { files as api, type FileAnswer } from '@zaki/contracts';
import { createHash, randomUUID } from 'node:crypto';
import type { Database, TenantTx } from '../database/index.js';
import { AppError, route, type ApiModule, type TenantContext } from '../kernel/index.js';
import { detectType } from './detect.js';
import { diskStore, type ObjectStore } from './disk.js';

export { detectType, diskStore, type ObjectStore };

/** `<tenant>/<year-month>/<random>` */
export const newStorageKey = (tenantId: string, now: Date) =>
  `${tenantId}/${now.toISOString().slice(0, 7)}/${randomUUID()}`;
/** The name a customer or an administrator saves the publisher's commitment under. */
export const commitmentFileName = (appVersion: string) => `engagement-zaki-${appVersion}.pdf`;
export const sha256Of = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

/** The bytes under a key, once they match the hash of their row. Throws `resource.not_found`. */
export async function readStored(
  store: Pick<ObjectStore, 'get'>,
  key: string,
  sha256: string,
): Promise<Buffer> {
  const bytes = await store.get(key);
  if (!bytes) throw new AppError('resource.not_found');
  if (sha256Of(bytes) !== sha256) throw new Error(`Stored file ${key} was changed on disk`);
  return bytes;
}

/** Bytes that are safe on disk, but belong to nobody until they are registered. */
export interface StagedFile {
  readonly tenantId: string;
  readonly key: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

export interface Files {
  /**
   * Writes the bytes. Call it before the transaction, which must not wait for a disk. A file
   * that is never registered is deleted after a day.
   */
  stage(file: FileAnswer & { readonly tenantId: string; readonly now: Date }): Promise<StagedFile>;
  /** Creates the row, in the transaction of the record that needs the file. */
  register(tx: TenantTx, staged: StagedFile, userId: string | null): Promise<string>;
  /**
   * Whether this person added the file. Ask before a record takes a file id from a request: once
   * attached, everybody who may see the record may read the file.
   */
  isFrom(tx: TenantTx, ctx: TenantContext, fileId: string): Promise<boolean>;
  /** The caller has checked the right to see it. Throws `resource.not_found`. */
  read(tx: TenantTx, tenantId: string, fileId: string): Promise<FileAnswer>;
}

/** Takes the space from the tenant's `storage_mb`. Files the system makes are not counted. */
export type TakeSpace = (tx: TenantTx, ctx: TenantContext, bytes: number) => Promise<void>;

const DAY_MS = 24 * 60 * 60 * 1000;

export function createFiles(deps: { db: Database; store: ObjectStore; takeSpace: TakeSpace }): {
  files: Files;
  module: ApiModule;
} {
  const { db, store, takeSpace } = deps;

  const files: Files = {
    async stage({ tenantId, now, name, mimeType, bytes }) {
      const key = newStorageKey(tenantId, now);
      await store.put(key, bytes);
      return { tenantId, key, name, mimeType, sizeBytes: bytes.length, sha256: sha256Of(bytes) };
    },
    async register(tx, staged, userId) {
      const row = await tx.storedFile.create({
        data: {
          tenantId: staged.tenantId,
          storageKey: staged.key,
          originalName: staged.name.slice(0, 255),
          mimeType: staged.mimeType,
          sizeBytes: BigInt(staged.sizeBytes),
          sha256: staged.sha256,
          uploadedById: userId,
        },
      });
      return row.id;
    },
    async isFrom(tx, ctx, fileId) {
      const { tenantId, identity } = ctx;
      const where = { tenantId, id: fileId, uploadedById: identity.userId, deletedAt: null };
      return (await tx.storedFile.count({ where })) > 0;
    },
    async read(tx, tenantId, fileId) {
      const row = await tx.storedFile.findFirst({
        where: { tenantId, id: fileId, deletedAt: null },
      });
      if (!row) throw new AppError('resource.not_found');
      const bytes = await readStored(store, row.storageKey, row.sha256);
      return { name: row.originalName, mimeType: row.mimeType, bytes };
    },
  };

  const module: ApiModule = {
    name: 'files',
    routes: [
      route(api.upload, async ({ query, body }, ctx) => {
        const mimeType = detectType(body, query.name);
        if (!mimeType) {
          throw new AppError('request.invalid', { fields: [{ path: '', code: 'file_type' }] });
        }
        const staged = await files.stage({
          tenantId: ctx.tenantId,
          now: ctx.now,
          name: query.name,
          mimeType,
          bytes: body,
        });
        try {
          const id = await db.withTenant(ctx, async (tx) => {
            await takeSpace(tx, ctx, staged.sizeBytes);
            return files.register(tx, staged, ctx.identity.userId);
          });
          return { id, name: query.name, mimeType, sizeBytes: staged.sizeBytes };
        } catch (error) {
          await store.delete(staged.key);
          throw error;
        }
      }),
      route(api.read, ({ params }, ctx) =>
        db.withTenant(ctx, async (tx) => {
          if (!(await files.isFrom(tx, ctx, params.id))) throw new AppError('resource.not_found');
          return files.read(tx, ctx.tenantId, params.id);
        }),
      ),
    ],
    jobs: [
      {
        name: 'files.delete-unregistered',
        everySeconds: 6 * 60 * 60,
        async run(now) {
          for await (const { prefix, keys } of store.olderThan(new Date(now.getTime() - DAY_MS))) {
            for (let at = 0; at < keys.length; at += 1000) {
              const group = keys.slice(at, at + 1000);
              const kept = await db.withTenant({ tenantId: prefix }, async (tx) => {
                const files = await tx.storedFile.findMany({
                  where: { tenantId: prefix, storageKey: { in: group } },
                  select: { storageKey: true },
                });
                // The publisher's commitments share the disk, not the table.
                const commitments = await tx.publisherCommitment.findMany({
                  where: { tenantId: prefix, documentStorageKey: { in: group } },
                  select: { documentStorageKey: true },
                });
                return new Set([
                  ...files.map((row) => row.storageKey),
                  ...commitments.map((row) => row.documentStorageKey),
                ]);
              });
              for (const key of group) if (!kept.has(key)) await store.delete(key);
            }
          }
        },
      },
    ],
  };
  return { files, module };
}
