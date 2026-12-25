import { createPublicKey, sign } from 'node:crypto';
import type { TenantTx } from '../../platform/database/index.js';
import type { Evidence } from './contract.js';
import type { Deps } from './ports.js';
import { presentReport } from './present.js';
import { toEntry, verifyCompany } from './verifier.js';

const PAGE = 1000;

/** What the DGI export pack needs from the chain. fiscal-dz.md, section 11.3. */
export const evidence = (deps: Deps): Evidence => ({
  async chains(tx, dossierId) {
    const chains = await tx.iscaChain.findMany({
      where: { dossierId, headSequenceNo: { gt: 0 } },
      include: { node: { select: { code: true, name: true, publicKey: true } } },
      orderBy: { id: 'asc' },
    });
    return chains.map((c) => ({
      id: c.id,
      nodeId: c.nodeId,
      nodeCode: c.node.code,
      nodeName: c.node.name,
      publicKey: c.node.publicKey,
      genesis: c.genesisHash,
      head: c.headSequenceNo,
    }));
  },

  async recordedBetween(tx, chainId, from, before) {
    const found = await tx.iscaChainEntry.aggregate({
      where: { chainId, occurredAt: { gte: from, lt: before } },
      _min: { sequenceNo: true },
      _max: { sequenceNo: true },
    });
    const { _min: first, _max: last } = found;
    return first.sequenceNo === null || last.sequenceNo === null
      ? null
      : { first: first.sequenceNo, last: last.sequenceNo };
  },

  async *entries(target, chainId, { first, last }) {
    let next = first;
    while (next <= last) {
      const page = await deps.db.withTenant({ tenantId: target.tenantId }, async (tx: TenantTx) =>
        (
          await tx.iscaChainEntry.findMany({
            where: { chainId, sequenceNo: { gte: next, lte: last } },
            orderBy: { sequenceNo: 'asc' },
            take: PAGE,
          })
        ).map((e) => ({ ...toEntry(e), documentNumber: e.documentNumber })),
      );
      if (page.length > 0) yield page;
      const end = page.at(-1);
      if (!end || page.length < PAGE) return;
      next = BigInt(end.sequenceNo) + 1n;
    }
  },

  async seals(tx, from) {
    const start = await tx.iscaTenantSeal.findFirst({
      where: { sealedAt: { lt: from } },
      orderBy: { sealNo: 'desc' },
      select: { sealNo: true },
    });
    const seals = await tx.iscaTenantSeal.findMany({
      where: { sealNo: { gte: start?.sealNo ?? 0n } },
      orderBy: { sealNo: 'asc' },
      include: { iscaSealCountersignature: true },
    });
    const nodes = await tx.syncNode.findMany({
      where: { id: { in: [...new Set(seals.map((s) => s.nodeId))] } },
      select: { id: true, publicKey: true },
    });
    const keys = new Map(nodes.map((n) => [n.id, n.publicKey]));
    return seals.map((s) => ({
      sealNo: s.sealNo.toString(),
      sealedAt: s.sealedAt.toISOString(),
      headsText: s.headsText,
      prevHash: s.prevHash,
      sealHash: s.sealHash,
      signature: s.signature,
      publicKey: keys.get(s.nodeId) ?? null,
      countersignature: s.iscaSealCountersignature && {
        keyId: s.iscaSealCountersignature.signingKeyId,
        signature: s.iscaSealCountersignature.signature,
        signedAt: s.iscaSealCountersignature.signedAt.toISOString(),
      },
    }));
  },

  async verify(target, run) {
    const reports = await verifyCompany(deps, target, run);
    return reports.map((r) => presentReport({ ...r, runBy: null }));
  },

  sign: (bytes) => ({
    publicKey: createPublicKey(deps.sealKey).export({ type: 'spki', format: 'pem' }).toString(),
    signature: sign(null, bytes, deps.sealKey).toString('base64url'),
  }),
});
