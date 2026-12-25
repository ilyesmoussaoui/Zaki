import type { Envelope, QuarantineReason, SyncReceipt } from '@zaki/contracts';
import { sha256Hex } from '@zaki/fiscal-engine';
import { receive, type ChainHead, type InboxStore } from '@zaki/sync-protocol';
import type { Prisma, TenantTx } from '../../../platform/database/index.js';
import {
  AppError,
  fiscalDateOf,
  type DeviceContext,
  type DossierContext,
} from '../../../platform/kernel/index.js';
import { anomalyKind, CLOCK_TOLERANCE_MS } from '../domain/anomalies.js';
import { isFactType, readFact } from '../domain/facts.js';
import { readStopped, stoppedText } from '../domain/quarantine.js';
import { recordsMatch, recordsOf } from '../domain/records.js';
import type { CashVanDeps } from '../ports.js';
import { lockNode } from '../repository/devices.js';
import { applyFact, ForeignRecord, type Finding, type TourRow } from './apply-fact.js';

type Sender = Pick<DeviceContext, 'tenantId' | 'device' | 'now' | 'requestId' | 'entitlements'>;

/** Undoes the envelope's transaction and tells why, so that the stream can be stopped. */
class Refused extends Error {
  constructor(
    readonly envelope: Envelope,
    readonly reason: QuarantineReason,
    readonly detail: string,
  ) {
    super(reason);
  }
}

/**
 * Takes what a phone recorded. Each envelope has a transaction of its own: all of an action is
 * saved, or none of it, and one bad envelope cannot undo the good ones before it.
 */
export async function receiveEnvelopes(
  deps: CashVanDeps,
  ctx: Sender,
  batch: readonly Envelope[],
): Promise<SyncReceipt> {
  const serverTime = ctx.now.toISOString();
  const ordered = [...batch].sort((a, b) => (BigInt(a.nodeSeq) < BigInt(b.nodeSeq) ? -1 : 1));
  let answer: SyncReceipt | null = null;
  for (const envelope of ordered) {
    answer = await receiveOne(deps, ctx, envelope, serverTime);
    const isStored = BigInt(answer.acknowledged) >= BigInt(envelope.nodeSeq);
    if (answer.status === 'QUARANTINED' || !isStored) break;
  }
  if (!answer) throw new Error('An empty batch passed the contract');
  return answer;
}

async function receiveOne(
  deps: CashVanDeps,
  ctx: Sender,
  envelope: Envelope,
  serverTime: string,
): Promise<SyncReceipt> {
  const inTransaction = (store: (tx: TenantTx) => InboxStore) =>
    deps.db.withTenant(ctx, (tx) => receive(store(tx), [envelope], serverTime));
  try {
    return await inTransaction((tx) => storeFor(deps, tx, ctx));
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return inTransaction((tx) => ({
      ...storeFor(deps, tx, ctx),
      accept: () => Promise.resolve(error.reason),
      quarantine: (refused, reason) => stop(tx, ctx, refused, reason, error.detail),
    }));
  }
}

function storeFor(deps: CashVanDeps, tx: TenantTx, ctx: Sender): InboxStore {
  const { tenantId, nodeId } = ctx.device;
  return {
    async load() {
      const node = await lockNode(tx, tenantId, nodeId);
      const chain = await tx.iscaChain.findFirstOrThrow({ where: { nodeId } });
      return {
        tenantId,
        nodeId,
        publicKey: node.publicKey,
        lastNodeSeq: node.lastNodeSeq,
        head: { chainId: chain.id, sequenceNo: chain.headSequenceNo, recordHash: chain.headHash },
        quarantine: node.status === 'QUARANTINED' ? readStopped(node.quarantineReason) : null,
      };
    },
    async signatureOf(nodeSeq) {
      const row = await tx.syncEnvelope.findFirst({
        where: { nodeId, nodeSeq, status: { not: 'QUARANTINED' } },
        select: { signature: true },
      });
      return row?.signature ?? null;
    },
    async accept(envelope, head) {
      try {
        await accept(deps, tx, ctx, envelope, head);
        return null;
      } catch (error) {
        // Deterministic: the same envelope would fail the same way tomorrow.
        if (error instanceof AppError) {
          const detail = `${error.code} ${JSON.stringify(error.details)}`;
          throw new Refused(envelope, reasonFor(error), detail);
        }
        if (error instanceof ForeignRecord) {
          throw new Refused(envelope, 'PAYLOAD_INVALID', error.message);
        }
        throw error;
      }
    },
    quarantine: (envelope, reason) => stop(tx, ctx, envelope, reason, null),
  };
}

const reasonFor = ({ code }: AppError): QuarantineReason =>
  code === 'audit.link_broken'
    ? 'CHAIN_LINK_BROKEN'
    : code.startsWith('fiscal.')
      ? 'RECORD_CONTENT_MISMATCH'
      : 'PAYLOAD_INVALID';

async function accept(
  deps: CashVanDeps,
  tx: TenantTx,
  ctx: Sender,
  envelope: Envelope,
  head: ChainHead,
): Promise<void> {
  const refuse = (reason: QuarantineReason, detail: string): never => {
    throw new Refused(envelope, reason, detail);
  };
  const { type, payload } = envelope;
  if (!isFactType(type)) return refuse('UNKNOWN_TYPE', type);
  const fact = readFact(type, payload);
  if (!fact) return refuse('PAYLOAD_INVALID', 'schema');
  const { tenantId, nodeId, code } = ctx.device;
  const tour: TourRow | null = await tx.vanTour.findFirst({
    where: { id: fact.data.tourId, nodeId },
    include: { vehicle: true, driver: true },
  });
  if (!tour) return refuse('PAYLOAD_INVALID', 'tour');
  const said = recordsOf(fact);
  for (const record of said) {
    if (record.tenantId !== tenantId || record.dossierId !== tour.dossierId) {
      return refuse('PAYLOAD_INVALID', 'company');
    }
    if (record.userId !== tour.driver.userId) return refuse('PAYLOAD_INVALID', 'driver');
  }
  if (!recordsMatch(said, envelope.records, envelope.createdAt)) {
    return refuse('RECORD_CONTENT_MISMATCH', 'records');
  }

  const company: DossierContext = {
    tenantId,
    dossierId: tour.dossierId,
    userId: tour.driver.userId,
    requestId: ctx.requestId,
    now: ctx.now,
    fiscalDate: fiscalDateOf(ctx.now),
    entitlements: ctx.entitlements,
  };
  // Always the company's chain first, then the phone's, so two validations never wait in a circle.
  const office = await deps.audit.begin(tx, company);
  const at = new Date(envelope.createdAt);
  const device = await deps.audit.deviceScope(tx, company, nodeId, at);
  const findings = await applyFact(
    { deps, tx, office, device, deviceCode: code, tour, records: envelope.records },
    fact,
  );
  if (at.getTime() > ctx.now.getTime() + CLOCK_TOLERANCE_MS) {
    findings.push({
      code: 'CLOCK_SKEW',
      expected: ctx.now.toISOString(),
      found: envelope.createdAt,
      entityType: 'van_tour',
      entityId: tour.id,
    });
  }

  const stored = await storeEnvelope(tx, ctx, envelope, {
    status: 'APPLIED',
    scopeDossierId: tour.dossierId,
    appliedAt: ctx.now,
    error: null,
  });
  await saveFindings(tx, ctx, tour, stored.id, findings);
  await tx.syncNode.updateMany({
    where: { id: nodeId },
    data: { lastNodeSeq: BigInt(envelope.nodeSeq), lastSyncAt: ctx.now, lastSeenAt: ctx.now },
  });
  const chain = await tx.iscaChain.findFirstOrThrow({ where: { nodeId } });
  if (chain.headHash !== head.recordHash) throw new Error('The chain did not follow the envelope');
}

async function storeEnvelope(
  tx: TenantTx,
  ctx: Sender,
  envelope: Envelope,
  state: Pick<
    Prisma.SyncEnvelopeUncheckedCreateInput,
    'status' | 'scopeDossierId' | 'appliedAt' | 'error'
  >,
) {
  const { tenantId, nodeId } = ctx.device;
  const nodeSeq = BigInt(envelope.nodeSeq);
  const content = {
    payloadType: envelope.type,
    // The whole envelope, so that another server can check and apply it again.
    payload: envelope as unknown as Prisma.InputJsonValue,
    payloadHash: sha256Hex(JSON.stringify(envelope.payload)),
    signature: envelope.signature,
    createdOnNodeAt: new Date(envelope.createdAt),
    ...state,
  };
  // A stopped envelope that is tried again takes the place of its first attempt.
  return tx.syncEnvelope.upsert({
    where: { tenantId_nodeId_nodeSeq: { tenantId, nodeId, nodeSeq } },
    create: { ...content, tenantId, nodeId, nodeSeq, createdAt: ctx.now },
    update: content,
  });
}

async function stop(
  tx: TenantTx,
  ctx: Sender,
  envelope: Envelope,
  reason: QuarantineReason,
  detail: string | null,
): Promise<void> {
  const { nodeId } = ctx.device;
  const nodeSeq = BigInt(envelope.nodeSeq);
  const text = stoppedText({ nodeSeq, reason }, detail);
  await tx.syncNode.updateMany({
    where: { id: nodeId },
    data: { status: 'QUARANTINED', quarantineReason: text, lastSeenAt: ctx.now },
  });
  // A number that was used twice keeps the envelope that was accepted.
  const applied = await tx.syncEnvelope.findFirst({ where: { nodeId, nodeSeq } });
  if (applied && applied.status !== 'QUARANTINED') return;
  await storeEnvelope(tx, ctx, envelope, {
    status: 'QUARANTINED',
    scopeDossierId: null,
    appliedAt: null,
    error: text,
  });
}

async function saveFindings(
  tx: TenantTx,
  ctx: Sender,
  tour: TourRow,
  envelopeId: string,
  findings: readonly Finding[],
): Promise<void> {
  if (findings.length === 0) return;
  await tx.syncAnomaly.createMany({
    data: findings.map(({ entityType, entityId, ...found }) => ({
      tenantId: tour.tenantId,
      envelopeId,
      scopeDossierId: tour.dossierId,
      kind: anomalyKind(found.code),
      entityType,
      entityId,
      details: { ...found, tourId: tour.id },
      createdAt: ctx.now,
    })),
  });
}
