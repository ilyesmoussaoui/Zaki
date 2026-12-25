# entitlements

Decides what each customer has. It resolves registry, preset and overrides into a snapshot, serves that snapshot to the guards, counts quotas, and signs or checks `license.jwt`. The rules are in [contracts.md, section 9](../../../../../docs/spec/contracts.md).

| | |
|---|---|
| Layer | 0 |
| Gated by | none, always on |
| Owns | `entitlement_snapshots`, `quota_usages`, `licenses`, `license_revocations`, `license_signing_keys` |
| Reads | `tenants`, `presets` and the override tables, which `super-admin` writes |

Other modules may import only `index.ts`. See [AGENTS.md](../../../../../AGENTS.md).

`app.ts` calls `createEntitlements` once. It returns the module, the snapshot provider, and `cloud` or `local` depending on `ZAKI_ROLE`.

## Changing a customer's rights

Every change to a tenant's status, preset or overrides ends with a new snapshot, in the same transaction:

```ts
const { announce } = await db.withPlatform(async (tx) => {
  // write the override
  return entitlements.cloud.publishSnapshot(tx, { tenantId, reason, now });
});
await announce();
```

- `announce()` tells the other processes and the open screens. If Redis is down, cached copies expire after 4 seconds.
- For an edited preset, publish each tenant in ascending order of id, so that two edits cannot deadlock.
- Overrides that expire are part of the snapshot as a schedule. Guards apply them on time, even on a server that is offline. The job `entitlements.end-trials` runs every 5 minutes to add the matching version to the history.

## Quotas

```ts
await consumeQuota(tx, { snapshot: ctx.entitlements, key: 'max_users', fiscalDate: ctx.fiscalDate });
```

| Function | For |
|---|---|
| `consumeQuota` | Creating an item. Refuses with `quota.exceeded` |
| `recordQuota` | Items that may never be refused, such as invoices received from a van |
| `releaseQuota` | Deactivating an item. Monthly quotas are never given back |
| `reconcileQuota` | Repairing a counter from the real rows |
| `quotaUsage` | The usage screen. `isNear` is true from 80 % |

The counter row stays locked until the commit. Call `consumeQuota` before locking a series, stock or a balance. `storage_mb` is counted in bytes.

## Switching a module off

The module that owns the data exports a `PreflightCheck`, and the composition root passes it to `createCloudEntitlements`. A module without a check gives the warning `preflight.not_checked`. For a `HYBRID_LOCAL` customer the check reads the cloud's copy, which can be older than the customer's own data.

## Licences

| State | When | Effect |
|---|---|---|
| `VALID` | Before `exp` | Normal |
| `GRACE` | `grace_days` after `exp` | Normal, with a banner |
| `LAPSED`, `MISSING` | After that, or no valid licence | `READ_ONLY` |

- A server receives the same licence until its rights change or half of its life has passed. Then `refreshLicense` renews it for the same duration.
- Revoking the licence in use puts a read-only one in its place, and renewals stay read-only until an operator issues again.
- A local server checks the signature every time it reads the token, so editing its database changes nothing. It refuses a licence older than its current one.
- Every use case that creates a legal record calls `provider.assertClock(tenantId, now)` first. It throws `license.clock_rollback` when the clock is behind the last record.

### Before the first on-premise release

`license/trusted-keys.ts` is empty, and a local server does not start until it holds a key. The vendor creates the key pair once, on a machine they trust, and keeps an offline backup:

```
openssl genpkey -algorithm ed25519 -out license_signing_key.pem
openssl pkey -in license_signing_key.pem -pubout
```

The private file becomes the cloud secret `LICENSE_SIGNING_KEY`. The public text goes into `trusted-keys.ts`. To replace the key, release the new public key first, then change the secret.
