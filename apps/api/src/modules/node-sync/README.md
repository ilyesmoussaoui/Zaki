# node-sync

Lets a customer work on their own server while the cloud keeps a read-only copy. The design, with the reason for each choice, is in [on-premise.md](../../../../../docs/spec/on-premise.md).

| | |
|---|---|
| Layer | 6 |
| Gated by | none. In the console, the roles `OWNER` and `ADMIN` |
| Owns | the `replication_*` tables, and the nodes of kind `LOCAL_SERVER` in `sync_nodes` |
| Files | the server's key and its place in the synchronisation, in `NODE_STATE_PATH`. They are in no backup, so a restored server cannot pass for the old one |

`app.ts` uses one of three faces:

| Function | Where | What it serves |
|---|---|---|
| `createCloudNodes` | the cloud | registers servers, activates them, receives their batches |
| `createSetup` | a server without an activation | the activation screen, and nothing else |
| `createServerNode` | an activated server | the state of the synchronisation, and the job that sends every 5 seconds |

`openInstallation` decides between the last two at start. After an activation the process restarts itself.

## What other modules must know

- **A new table joins by itself** when its primary key starts with `tenant_id`. One that must stay on its machine is named in the function `zaki_replication_rule`, in the migration that adds it.
- **A job that writes for customers skips the copies**: tenants with a row in `replication_tenants` whose mode is `REPLICA`. Otherwise the copy differs from its source, and the next batch is refused.
- **On a copy, every write answers `tenant.managed_by_server`.** The kernel does it. Modules do nothing.

## Trying it

`src/on-premise/on-premise.integration.test.ts` runs a cloud and servers in one process. `docker/on-premise/rehearse.mjs` plays the whole life of a server with the real images: install, activate, cut the network, back up, restore, update, and undo a bad update. Run it before each release.
