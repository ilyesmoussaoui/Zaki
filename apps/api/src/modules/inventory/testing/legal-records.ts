import { nextEntry, type LegalRuleset } from '@zaki/fiscal-engine';
import type { TestDatabase } from '../../../testing/index.js';
import { AppError } from '../../../platform/kernel/index.js';
import type { AuditIsca } from '../../audit-isca/index.js';
import type { FiscalDz, NewTaxEntry } from '../../fiscal-dz/index.js';

/**
 * Plain stand-ins for the two legal modules, so that these suites do not depend on them. They
 * write real chain entries and numbers: PostgreSQL checks each one when the transaction commits.
 */
export async function createHomeNode(t: TestDatabase, tenantId: string, dossierId: string) {
  const { id: nodeId } = await t.insert('sync_nodes', {
    tenant_id: tenantId,
    id: crypto.randomUUID(),
    code: `N${dossierId.slice(0, 6)}`,
    name: 'Cloud',
    kind: 'CLOUD',
    status: 'ACTIVE',
    public_key: 'none',
  });
  await t.sql('UPDATE dossiers SET home_node_id = $1 WHERE id = $2', [nodeId, dossierId]);
  await t.sql(
    `INSERT INTO isca_chains (tenant_id, dossier_id, id, node_id, genesis_hash, head_hash)
     SELECT $1, $2, c, $3, h, h
       FROM (SELECT c, zaki_chain_genesis($1, $2, $3, c) AS h FROM (SELECT uuidv7() AS c)) x`,
    [tenantId, dossierId, nodeId],
  );
}

export const testAudit: AuditIsca = {
  async begin(tx, ctx) {
    const [chain] = await tx.$queryRaw<{ id: string; node_id: string }[]>`
      SELECT id, node_id FROM isca_chains
       WHERE tenant_id = ${ctx.tenantId}::uuid AND dossier_id = ${ctx.dossierId}::uuid
         AND node_id = (SELECT home_node_id FROM dossiers WHERE id = ${ctx.dossierId}::uuid)
         FOR NO KEY UPDATE`;
    if (!chain) throw new Error('The company has no chain: call createHomeNode');
    return { ...ctx, chainId: chain.id, nodeId: chain.node_id };
  },
  async append(tx, v, record) {
    const head = await tx.iscaChain.findFirstOrThrow({ where: { id: v.chainId } });
    const entry = nextEntry(
      { chainId: head.id, sequenceNo: `${head.headSequenceNo}`, recordHash: head.headHash },
      {
        recordType: record.type.toLowerCase(),
        recordId: record.id,
        occurredAt: v.now.toISOString(),
        payload: record.payload,
      },
    );
    const stamp = {
      chainId: v.chainId,
      sequenceNo: BigInt(entry.sequenceNo),
      prevHash: entry.prevHash,
      recordHash: entry.recordHash,
      occurredAt: v.now,
    };
    await tx.iscaChainEntry.create({
      data: {
        ...stamp,
        tenantId: v.tenantId,
        dossierId: v.dossierId,
        recordType: record.type,
        recordId: record.id,
        documentNumber: record.documentNumber,
        canonicalText: entry.canonicalText,
        payloadHash: entry.payloadHash,
      },
    });
    return stamp;
  },
  async position(tx, v) {
    return (await tx.iscaChain.findFirstOrThrow({ where: { id: v.chainId } })).headSequenceNo;
  },
};

const PREFIX: Partial<Record<string, string>> = {
  STOCK_OPERATION: 'MVT',
  STOCK_TRANSFER: 'BT',
  INVENTORY_COUNT: 'INV',
  BON_COMMANDE: 'BCF',
  BON_RECEPTION: 'BR',
  FACTURE_FOURNISSEUR: 'FF',
  AVOIR_FOURNISSEUR: 'AVF',
};

export function testFiscal(ruleset: LegalRuleset | null) {
  const entries: NewTaxEntry[] = [];
  const rulesetOn = async (): Promise<LegalRuleset> => {
    if (!ruleset) throw new AppError('fiscal.ruleset_missing');
    return ruleset;
  };
  const fiscal: FiscalDz = {
    rulesetOn,
    rulesetById: rulesetOn,
    async allocateNumber(tx, v, { documentType, issueDate }) {
      const fiscalYear = Number(issueDate.slice(0, 4));
      const key = { dossierId: v.dossierId, documentType, fiscalYear, seriesCode: 'MAIN' };
      await tx.numberingSeries.createMany({
        data: [
          {
            ...key,
            tenantId: v.tenantId,
            prefix: PREFIX[documentType] ?? documentType,
            ownerNodeId: v.nodeId,
          },
        ],
        skipDuplicates: true,
      });
      const { id } = await tx.numberingSeries.findFirstOrThrow({ where: key });
      const [taken] = await tx.$queryRaw<{ number_value: bigint; number: string }[]>`
        SELECT * FROM zaki_take_number(${v.tenantId}::uuid, ${id}::uuid, ${issueDate}::date)`;
      if (!taken) throw new Error('zaki_take_number returned nothing');
      return { seriesId: id, fiscalYear, numberValue: taken.number_value, number: taken.number };
    },
    async recordTax(_tx, _v, added) {
      entries.push(...added);
    },
    regulariseCashPurchase: async () => '0.0000',
  };
  return { fiscal, entries };
}
