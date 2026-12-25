import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  type KeyObject,
} from 'node:crypto';
import { mkdir, open, readFile, rename } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';

export interface NodeKey {
  readonly publicKey: string;
  readonly privateKey: KeyObject;
}

const position = z.object({ nodeId: z.uuid(), seq: z.string().regex(/^\d+$/) });
const backupNote = z.object({
  at: z.iso.datetime(),
  sizeBytes: z.number(),
  failedAt: z.iso.datetime().nullable().default(null),
});
export type BackupNote = z.infer<typeof backupNote>;

/**
 * What belongs to this machine and not to its database, on a volume that no backup contains. A
 * database restored elsewhere, or put back to yesterday, therefore does not find its place here,
 * and the server asks for a new activation instead of writing a second version of the same series.
 */
export interface NodeFolder {
  /** The key in use. */
  key(): Promise<NodeKey | null>;
  /** The key of an activation in progress, made on first use and kept for a retry. */
  nextKey(): Promise<NodeKey>;
  /** The same, without making one: the worker looks here while the web server activates. */
  pendingKey(): Promise<NodeKey | null>;
  /** Puts the next key in use, for this database only. Harmless when already done. */
  adoptNextKey(databaseId: string): Promise<void>;
  /** The database that the key belongs to. */
  database(): Promise<string | null>;
  /** The last batch this machine sealed. */
  position(): Promise<{ nodeId: string; seq: bigint } | null>;
  savePosition(nodeId: string, seq: bigint): Promise<void>;
  /** Written by the backup service. */
  backup(): Promise<BackupNote | null>;
}

const isMissing = (error: unknown) =>
  error instanceof Error && 'code' in error && error.code === 'ENOENT';
const textOf = (path: string) =>
  readFile(path, 'utf8').catch((error: unknown) => {
    if (isMissing(error)) return null;
    throw error;
  });

const toKey = (pem: string): NodeKey => {
  const privateKey = createPrivateKey(pem);
  const { x } = createPublicKey(privateKey).export({ format: 'jwk' });
  if (privateKey.asymmetricKeyType !== 'ed25519' || !x) throw new Error('Not an Ed25519 key');
  return { publicKey: x, privateKey };
};

export const signText = (key: Pick<NodeKey, 'privateKey'>, text: string): string =>
  sign(null, Buffer.from(text), key.privateKey).toString('base64url');

export function nodeFolder(root: string): NodeFolder {
  const at = (name: string) => join(root, name);
  /** Safe against a power cut: written beside, flushed, then renamed. */
  const save = async (name: string, text: string) => {
    await mkdir(root, { recursive: true });
    const draft = at(`${name}.part`);
    const file = await open(draft, 'w', 0o600);
    try {
      await file.writeFile(text);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(draft, at(name));
    const folder = await open(dirname(at(name)), 'r');
    try {
      await folder.sync();
    } finally {
      await folder.close();
    }
  };
  const json = async <T>(name: string, schema: z.ZodType<T>): Promise<T | null> => {
    const text = await textOf(at(name));
    return text === null ? null : schema.parse(JSON.parse(text));
  };
  const read = async (name: string) => {
    const pem = await textOf(at(name));
    return pem === null ? null : toKey(pem);
  };
  return {
    key: () => read('node.key'),
    async nextKey() {
      const existing = await read('next.key');
      if (existing) return existing;
      const { privateKey } = generateKeyPairSync('ed25519');
      const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
      await save('next.key', pem);
      return toKey(pem);
    },
    pendingKey: () => read('next.key'),
    async adoptNextKey(databaseId) {
      // First, so that a power cut between the two leaves an activation that can be finished.
      await save('database', databaseId);
      await rename(at('next.key'), at('node.key')).catch((error: unknown) => {
        if (!isMissing(error)) throw error;
      });
    },
    database: async () => (await textOf(at('database')))?.trim() ?? null,
    async position() {
      const saved = await json('position.json', position);
      return saved && { nodeId: saved.nodeId, seq: BigInt(saved.seq) };
    },
    savePosition: (nodeId, seq) =>
      save('position.json', JSON.stringify({ nodeId, seq: seq.toString() })),
    // A half-written note is no reason to stop the synchronisation.
    backup: () => json('backup.json', backupNote).catch(() => null),
  };
}
