import type { LocalDeps, ServerIdentity } from '../ports.js';
import { databaseId, ownPosition } from '../repository.js';

export type Installation =
  | { readonly state: 'READY'; readonly identity: ServerIdentity }
  | { readonly state: 'NEW' }
  /** This machine must not write for the customer that its database names. */
  | { readonly state: 'RESTORED' };

/**
 * Decides at start whether this server may work. The database and the machine's own folder must
 * tell the same story; after any restore they do not.
 */
export async function openInstallation(
  deps: Pick<LocalDeps, 'db' | 'folder'>,
): Promise<Installation> {
  const { db, folder } = deps;
  const own = await db.withPlatform(async (tx) => {
    const position = await ownPosition(tx);
    if (!position) return null;
    const { tenantId, nodeId } = position;
    await db.setTenant(tx, tenantId);
    const node = await tx.syncNode.findUniqueOrThrow({
      where: { tenantId_id: { tenantId, id: nodeId } },
    });
    return { ...position, publicKey: node.publicKey, database: await databaseId(tx) };
  });
  if (!own) return { state: 'NEW' };

  let key = await folder.key();
  if (key?.publicKey !== own.publicKey) {
    // The activation was saved, and the machine stopped before it could adopt the key.
    if ((await folder.pendingKey())?.publicKey !== own.publicKey) return { state: 'RESTORED' };
    await folder.adoptNextKey(own.database);
    key = await folder.key();
  }
  // The position below cannot tell a backup put back within the seconds before the next batch,
  // and a document printed in those seconds would lend its number to a second one.
  if (!key || (await folder.database()) !== own.database) return { state: 'RESTORED' };
  const sealed = await folder.position();
  if (sealed?.nodeId === own.nodeId && sealed.seq > own.seq) return { state: 'RESTORED' };
  const { tenantId, nodeId, publicKey } = own;
  return { state: 'READY', identity: { tenantId, nodeId, publicKey, privateKey: key.privateKey } };
}
