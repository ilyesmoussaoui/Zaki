import { generateKeyPairSync } from 'node:crypto';
import type { TestDatabase } from '../../../testing/index.js';
import type { Deps } from '../ports.js';

export const nodeKey = generateKeyPairSync('ed25519');
export const nodePem = nodeKey.publicKey.export({ type: 'spki', format: 'pem' }).toString();

export const testDeps = (t: TestDatabase, over: Partial<Deps> = {}): Deps => ({
  db: t.db,
  store: { get: () => Promise.resolve(null) },
  own: { kind: 'CLOUD' },
  sealKey: nodeKey.privateKey,
  serializers: [],
  rulesetDefects: () => Promise.resolve([]),
  tenants: async () =>
    (await t.sql<{ id: string }>('SELECT id FROM tenants ORDER BY id')).map((r) => r.id),
  clock: () => new Date('2027-01-04T18:00:00.000Z'),
  ...over,
});
