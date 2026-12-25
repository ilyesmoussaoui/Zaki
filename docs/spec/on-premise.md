# A customer's own server

How a server at a customer's site is installed, activated, kept in step with the cloud, updated, backed up and replaced. Code: `apps/api/src/modules/node-sync`, migration `20261227040200_replication`, `docker/on-premise/zaki.sh`. Test of the whole story: `apps/api/src/on-premise`.

## 1. Rules

1. **One writer.** A company's records are written by one machine at a time, its home node. When a customer has a server, the cloud holds a copy that can be read but not changed. PostgreSQL itself refuses (`ZK040`, shown as `tenant.managed_by_server`).
2. **Work never waits for the internet.** Everything is validated, numbered, hashed and signed on the server. The cloud is told afterwards.
3. **A replaced machine is a new machine.** After a restore or a move, the server gets a new node, key, hash chain and, for the rest of the year, its own number series (`FAC-S2-2027-000001`). The new chain begins with an entry that names the last entry of the old one. Two machines can therefore never issue the same number.
4. **Internet and USB key are equal.** Both carry the same signed content.

## 2. Activation

1. In the control plane the vendor registers a server and reads out a code, `7K2M-90QX-4BTV-R3HF`. It has 80 random bits, is valid for 7 days, and only its hash is stored.
2. The customer opens the address of the new server and types the code. The server makes an Ed25519 key, which never leaves it, and sends the code, its public key and a signature by that key.
3. In one transaction the cloud retires the previous node, names the new home node, freezes its own copy and issues the licence. It answers with a **bundle** signed with the licence key: licence, identity of the companies, legal rates, and where the previous machine's records ended.
4. The server copies the customer's existing records page by page, checks every link between rows and every hash chain, installs the licence and starts. Files follow in the background.

Each step can be repeated. The same server may use its code again until it expires; another machine cannot.

**Without internet:** the first screen gives a request file. The vendor exchanges it in the control plane for an activation file, which holds the bundle and all pages and is sealed by a signature. It is limited to 512 MB compressed; a longer history needs the internet once.

A PIN is protected with the secret of its installation, so users set their approval PIN again after a move or a restore. Passwords stay valid.

## 3. Synchronisation

A trigger logs each change of a business row on the server. Every five seconds the worker seals the log into a batch of whole transactions. A batch has a number, the hash of its content, the hash of the previous batch and the server's signature. The cloud applies one batch in one transaction, as the application's own database role, so row-level security and every fiscal trigger check the content a second time. It refuses what only the control plane decides, such as the legal identity of a company or its servers, because the customer holds the key that signs the batches. It then confirms the batch; until that moment the server keeps it.

| What | Direction |
|---|---|
| All business tables, users, hash chains, change journal | up |
| Company settings that the customer edits, places of business | up |
| Legal identity, nodes, publisher commitments, legal rates, licence | down |
| Failed logins, last login, sessions, idempotency keys, events | stay where they are |
| Content of files | up, one by one, checked against the hash in its row |

Every minute the server contacts the cloud, even when nothing changed. It reports its version, last backup, free disk space and waiting changes, and receives a new bundle when the vendor changed something. The licence renews itself this way when half of its life has passed. After a failure it tries again after 10 seconds, then less often, up to 5 minutes.

Special cases:

- **An answer is lost.** The batch is sent again and the cloud recognises it by its hash.
- **The clock is wrong.** The cloud answers with its time, and the server signs with the corrected one. Validations still check the server's clock against its last chain entry.
- **The cloud refuses a batch** (`node.batch_refused`). Nothing of it is kept, later ones wait, and both sides show the reason. The customer goes on working.
- **The server is newer than the cloud** (`node.cloud_outdated`). Its batches wait. Update the cloud first; an older server always works with a newer cloud.
- **The old machine comes back.** The cloud answers `device.revoked`. The machine marks itself as retired and validates nothing more.

A new table joins by itself. Its primary key must start with `tenant_id`. A table that must stay out is named in the function `zaki_replication_rule`. A job that writes for customers must leave out the ones with a row in `replication_tenants` whose mode is `REPLICA`.

### Drivers' phones

A van sends its day to the server itself, on the network of the depot. There is no relay through the internet: a van that is on the road keeps everything and sends it when it is back.

A browser installs the driver app, and lets it work without a network, only from an address whose certificate it trusts. With the server's own certificate, each phone needs it once:

1. On the depot's Wi-Fi, open `http://<address of the server>/zaki-certificate.crt` and keep the file.
2. On Android: Settings, Security, Install a certificate, CA certificate. Compare its SHA-256 with the code that `zaki.sh certificate` shows, which is its first 20 characters.
3. Open `https://<address of the server>/van/` and add it to the home screen.

A customer with a domain name avoids this: with `CADDY_TLS` set to an e-mail address and the server reachable from the internet, the certificate is a public one.

## 4. Backup and restore

`zaki.sh backup`, and every night: the database, the files and their SHA-256. The key of the server, its position and the identity of the database it was activated with are deliberately not part of it. At start, the server compares them with its database. Every restore makes another database, so even a backup made a minute ago asks for a new activation code: a document printed since then would otherwise lend its number to a second one.

At that activation the cloud says up to which batch it knows the old machine:

| Backup compared with the cloud | What happens |
|---|---|
| Holds the same work, or more, done without internet | The backup is used. The extra batches are signed again by the new server and sent |
| Is older | Refused with `node.backup_behind_cloud`. `zaki.sh restore from-cloud` empties the server and copies the newer data from the cloud |
| Tells another story, or belongs to somebody else | Refused with `node.backup_diverged`. Nothing is changed; a person must look |

Work that was neither sent nor backed up is lost with the machine. With internet that is a few seconds; without internet it is the time since the last backup. Point `BACKUP_DIR` to a second disk.

## 5. Updates

`zaki.sh update <folder>` loads the new images, stops the application, makes a backup, migrates and starts. If the new version is not healthy within five minutes, it puts back the old version and the backup. Nobody worked in between, so nothing is lost and the server keeps its identity. This is the only restore that does.

## 6. Vendor keys

A release trusts the public keys in `apps/api/vendor-keys`. Create the pair on the cloud with `docker/generate-secrets.sh cloud`, then publish the public half with `docker/generate-secrets.sh public-key`. Losing the private key means that no server can renew its licence until it is updated to a release with a new key.
