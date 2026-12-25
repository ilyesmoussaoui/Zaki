import { describe, expect, it } from 'vitest';
import { createMemoryCache } from '../../platform/cache/index.js';
import { createDatabase } from '../../platform/database/index.js';
import { createEntitlements } from './index.js';
import { NOW, TENANT } from './testing/fixtures.js';
import { testKey } from './testing/keys.js';

/** Nothing listens on this port: creating the module must not connect. */
const parts = () => ({
  db: createDatabase({ app: 'postgresql://nobody@127.0.0.1:1/none' }),
  cache: createMemoryCache(),
});

const bound = (made: ReturnType<typeof createEntitlements>) =>
  made.module.routes?.map(({ endpoint }) => endpoint.id);

describe('createEntitlements', () => {
  it('gives the cloud its control plane functions and the trial job', () => {
    const made = createEntitlements({
      ...parts(),
      config: { role: 'cloud', licenseSigning: testKey() },
    });
    expect(made.cloud).not.toBeNull();
    expect(made.local).toBeNull();
    expect(bound(made)).toEqual(['session.entitlements']);
    expect(made.module.jobs?.map((job) => [job.name, job.everySeconds])).toEqual([
      ['entitlements.end-trials', 300],
    ]);
  });

  it('gives a local server licence installation, and no way to publish or sign', () => {
    const { publicKeyPem } = testKey();
    const made = createEntitlements({
      ...parts(),
      config: { role: 'local', licenseSigning: null },
      local: {
        node: { tenantId: TENANT, publicKey: publicKeyPem },
        trustedClock: { lastRecordedAt: async () => NOW },
        trustedKeys: [testKey().publicKeyPem],
      },
    });
    expect(made.cloud).toBeNull();
    expect(made.local).not.toBeNull();
    expect(bound(made)).toEqual(['session.entitlements']);
    expect(made.module.jobs).toEqual([]);
  });

  it('refuses a configuration that misses what its role needs', () => {
    expect(() =>
      createEntitlements({ ...parts(), config: { role: 'cloud', licenseSigning: null } }),
    ).toThrow('signing key');
    expect(() =>
      createEntitlements({ ...parts(), config: { role: 'local', licenseSigning: null } }),
    ).toThrow('node and trusted clock');
  });
});
