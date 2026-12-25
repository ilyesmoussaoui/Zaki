import { randomUUID } from 'node:crypto';
import type { PlatformTx } from '../../../platform/database/index.js';
import { AppError } from '../../../platform/kernel/index.js';
import { sha256 } from '../domain/snapshot.js';
import {
  keyFingerprint,
  licensedLifecycle,
  readOwnLicense,
  type License,
  type LicenseSigner,
} from '../license/license.js';
import {
  findLicense,
  findLocalServer,
  insertLicense,
  insertRevocation,
  latestSnapshot,
  licensesOf,
  lockTenant,
  type LicenseRow,
} from '../repository.js';

export interface IssuedLicense {
  readonly id: string;
  /** The content of license.jwt. */
  readonly token: string;
  readonly license: License;
}

export interface IssueRequest {
  readonly tenantId: string;
  readonly nodeId: string;
  readonly expiresAt: Date;
  readonly graceDays: number;
  readonly issuedById: string;
  readonly now: Date;
}

/** Signs the tenant's current rights for one local server. Ends any restriction left by a revocation. */
export async function issueLicense(
  signer: LicenseSigner,
  tx: PlatformTx,
  request: IssueRequest,
): Promise<IssuedLicense> {
  if (request.expiresAt.getTime() <= request.now.getTime()) {
    throw new AppError('license.invalid', { params: { reason: 'already_expired' } });
  }
  await lockTenant(tx, request.tenantId);
  return sign(signer, tx, {
    ...request,
    nodeFingerprint: await fingerprintOf(tx, request.tenantId, request.nodeId),
    restricted: false,
  });
}

export interface Revocation {
  readonly tenantId: string;
  /** The read-only licence that took its place, or null when a newer licence was already in use. */
  readonly replacement: IssuedLicense | null;
}

/**
 * Revokes a licence. A server in use cannot be told directly, so a read-only licence takes the
 * place of its current one and is what it receives at its next contact. The customer keeps access
 * to the records.
 */
export async function revokeLicense(
  signer: LicenseSigner,
  tx: PlatformTx,
  request: { licenseId: string; reason: string; revokedById: string; now: Date },
): Promise<Revocation> {
  const found = await findLicense(tx, request.licenseId);
  if (!found) throw new AppError('resource.not_found');
  await lockTenant(tx, found.tenantId);
  // Read again: another operator may have revoked it while we waited for the lock.
  const row = await findLicense(tx, request.licenseId);
  if (!row || row.revoked) {
    throw new AppError('resource.invalid_state', { params: { reason: 'license_revoked' } });
  }
  const { nodeFingerprint, expiresAt, graceDays } = readOwnLicense(row.token);
  const inUse = currentLicense(await licensesOf(tx, row.tenantId), nodeFingerprint);
  await insertRevocation(tx, {
    licenseId: row.id,
    revokedById: request.revokedById,
    reason: request.reason,
    createdAt: request.now,
  });
  if (inUse?.id !== row.id) return { tenantId: row.tenantId, replacement: null };
  const replacement = await sign(signer, tx, {
    tenantId: row.tenantId,
    nodeFingerprint,
    expiresAt,
    graceDays,
    issuedById: request.revokedById,
    restricted: true,
    now: request.now,
  });
  return { tenantId: row.tenantId, replacement };
}

/**
 * What a local server receives when it contacts the cloud. The same licence is returned until the
 * rights change or half of its life has passed; then it is renewed for the same duration. A
 * suspended customer is renewed too, because the suspension is part of the licence.
 */
export async function refreshLicense(
  signer: LicenseSigner,
  tx: PlatformTx,
  request: { tenantId: string; nodeId: string; now: Date },
): Promise<IssuedLicense> {
  const { tenantId, now } = request;
  await lockTenant(tx, tenantId);
  const nodeFingerprint = await fingerprintOf(tx, tenantId, request.nodeId);
  const current = currentLicense(await licensesOf(tx, tenantId), nodeFingerprint);
  // The first licence of a server is always issued by a person.
  if (!current) throw new AppError('resource.not_found');
  const { license } = current;
  const latest = await latestSnapshot(tx, tenantId);
  const life = license.expiresAt.getTime() - license.issuedAt.getTime();
  const isFresh = now.getTime() < license.issuedAt.getTime() + life / 2;
  if (isFresh && latest?.snapshot.version === license.snapshot.version) return current;
  return sign(signer, tx, {
    tenantId,
    nodeFingerprint,
    expiresAt: new Date(now.getTime() + life),
    graceDays: license.graceDays,
    issuedById: null,
    restricted: license.restricted,
    now,
  });
}

/** The newest licence of a server that was not revoked. */
export function currentLicense(
  rows: readonly LicenseRow[],
  nodeFingerprint: string,
): IssuedLicense | null {
  for (const row of rows) {
    if (row.revoked) continue;
    const license = readOwnLicense(row.token);
    if (license.nodeFingerprint === nodeFingerprint)
      return { id: row.id, token: row.token, license };
  }
  return null;
}

async function fingerprintOf(tx: PlatformTx, tenantId: string, nodeId: string): Promise<string> {
  const node = await findLocalServer(tx, tenantId, nodeId);
  if (!node) throw new AppError('resource.not_found');
  if (node.kind !== 'LOCAL_SERVER' || node.status === 'RETIRED') {
    throw new AppError('resource.invalid_state', { params: { reason: 'not_a_local_server' } });
  }
  return keyFingerprint(node.publicKey);
}

async function sign(
  signer: LicenseSigner,
  tx: PlatformTx,
  request: {
    tenantId: string;
    nodeFingerprint: string;
    expiresAt: Date;
    graceDays: number;
    issuedById: string | null;
    restricted: boolean;
    now: Date;
  },
): Promise<IssuedLicense> {
  const { tenantId, restricted } = request;
  const latest = await latestSnapshot(tx, tenantId);
  if (!latest) {
    throw new AppError('resource.invalid_state', { params: { reason: 'snapshot_missing' } });
  }
  const { snapshot } = latest;
  const license: License = {
    serial: randomUUID(),
    nodeFingerprint: request.nodeFingerprint,
    issuedAt: wholeSecond(request.now),
    expiresAt: wholeSecond(request.expiresAt),
    graceDays: request.graceDays,
    restricted,
    snapshot: { ...snapshot, lifecycle: licensedLifecycle(snapshot.lifecycle, restricted) },
  };
  const token = await signer.sign(license);
  const { id } = await insertLicense(tx, {
    tenantId,
    snapshotId: latest.id,
    keyId: signer.keyId,
    publicKeyPem: signer.publicKeyPem,
    serial: license.serial,
    token,
    tokenHash: sha256(token),
    issuedAt: license.issuedAt,
    expiresAt: license.expiresAt,
    graceDays: license.graceDays,
    issuedById: request.issuedById,
  });
  return { id, token, license };
}

/** JWT dates have no fraction, so the row and the token must agree on the whole second. */
function wholeSecond(date: Date): Date {
  return new Date(Math.floor(date.getTime() / 1000) * 1000);
}
