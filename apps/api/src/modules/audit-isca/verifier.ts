import { canonicalize, ChainVerifier, type ChainEntry, type Finding } from '@zaki/fiscal-engine';
import type { $Enums, Prisma, TenantTx } from '../../platform/database/index.js';
import { AppError } from '../../platform/kernel/index.js';
import type { ChainRecord, ChainSerializer } from './contract.js';
import type { Deps } from './ports.js';
import { checkSeals, publicKeyOf, signatureIsValid } from './seals.js';

const PAGE = 500;
/** Stored with the report. The count covers all of them. */
export const KEPT_FINDINGS = 200;

export interface Target {
  readonly tenantId: string;
  readonly dossierId: string;
}
type Chain = Prisma.IscaChainGetPayload<{ include: { node: true } }>;

/** Collects findings without letting a ruined database fill the memory. */
class Findings {
  readonly kept: Finding[] = [];
  count = 0;
  firstBroken: bigint | null = null;

  add(found: readonly Finding[]): void {
    this.count += found.length;
    for (const f of found) {
      if (this.kept.length < KEPT_FINDINGS) this.kept.push(f);
      if (f.sequenceNo === null) continue;
      const at = BigInt(f.sequenceNo);
      if (this.firstBroken === null || at < this.firstBroken) this.firstBroken = at;
    }
  }
}

export const toEntry = (e: Prisma.IscaChainEntryGetPayload<object>): ChainEntry => ({
  sequenceNo: e.sequenceNo.toString(),
  recordType: e.recordType.toLowerCase(),
  recordId: e.recordId,
  occurredAt: e.occurredAt.toISOString(),
  canonicalText: e.canonicalText,
  payloadHash: e.payloadHash,
  prevHash: e.prevHash,
  recordHash: e.recordHash,
});

/** First field that differs, so a person knows where to look. */
function firstDifference(hashed: string, rebuilt: string): Finding['detail'] {
  const walk = (a: unknown, b: unknown, path: string): Finding['detail'] | null => {
    if (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null) {
      const [x, y] = [a as Record<string, unknown>, b as Record<string, unknown>];
      for (const key of new Set([...Object.keys(x), ...Object.keys(y)])) {
        const found = walk(x[key], y[key], path ? `${path}.${key}` : key);
        if (found) return found;
      }
      return null;
    }
    if (a === b) return null;
    const show = (v: unknown) => (v === undefined ? '' : (JSON.stringify(v) ?? '')).slice(0, 200);
    return { field: path, expected: show(a), found: show(b) };
  };
  try {
    return walk(JSON.parse(hashed), JSON.parse(rebuilt), '') ?? {};
  } catch {
    return {};
  }
}

const textDetail = (detail: unknown): Finding['detail'] =>
  Object.fromEntries(
    Object.entries(detail as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')]),
  );

/** What the database can compare by itself, over all modules. */
async function auditRows(
  tx: TenantTx,
  { serializers }: Pick<Deps, 'serializers'>,
  { tenantId, dossierId }: Target,
) {
  // A type that is not compared row by row says nothing about what was derived from it either.
  const compared = serializers.map((s) => s.type);
  const rows = await tx.$queryRaw<
    {
      code: Finding['code'];
      record_type: string;
      record_id: string;
      chain_id: string | null;
      sequence_no: bigint | null;
      detail: unknown;
    }[]
  >`SELECT code, record_type, record_id::text, chain_id::text, sequence_no, detail
      FROM zaki_audit_rows(${tenantId}::uuid, ${dossierId}::uuid) ORDER BY sequence_no`;
  const numbers = await tx.$queryRaw<
    { code: Finding['code']; document: string; record_id: string | null; detail: unknown }[]
  >`SELECT code, document, record_id::text, detail
      FROM zaki_audit_numbers(${tenantId}::uuid, ${dossierId}::uuid) ORDER BY document`;
  const totals = await tx.$queryRaw<
    {
      record_type: string;
      document: string | null;
      record_id: string;
      sequence_no: bigint | null;
      detail: unknown;
    }[]
  >`SELECT record_type, document, record_id::text, sequence_no, detail
      FROM zaki_audit_totals(${tenantId}::uuid, ${dossierId}::uuid)
    UNION ALL
    SELECT record_type, document, record_id::text, sequence_no, detail
      FROM zaki_audit_derived(${tenantId}::uuid, ${dossierId}::uuid)
     WHERE record_type = ANY (${compared})
    UNION ALL
    SELECT record_type, document, record_id::text, sequence_no, detail
      FROM zaki_audit_returns(${tenantId}::uuid, ${dossierId}::uuid)
     WHERE record_type = ANY (${compared}) ORDER BY document`;
  const [{ found: hasRecords } = { found: false }] = await tx.$queryRaw<{ found: boolean }[]>`
    SELECT EXISTS (SELECT 1 FROM isca_chain_entries
                    WHERE tenant_id = ${tenantId}::uuid AND dossier_id = ${dossierId}::uuid) AS found`;
  return {
    hasRecords: hasRecords || rows.length > 0,
    byChain: rows.map((r) => ({
      chainId: r.chain_id,
      finding: {
        code: r.code,
        sequenceNo: r.sequence_no?.toString() ?? null,
        recordType: r.record_type.toLowerCase(),
        recordId: r.record_id,
        detail: textDetail(r.detail),
      },
    })),
    ofCompany: [
      ...numbers.map((n) => ({
        code: n.code,
        sequenceNo: null,
        recordType: null,
        recordId: n.record_id,
        detail: { document: n.document, ...textDetail(n.detail) },
      })),
      ...totals.map((d) => ({
        code: 'TOTALS_MISMATCH' as const,
        sequenceNo: d.sequence_no?.toString() ?? null,
        recordType: d.record_type.toLowerCase(),
        recordId: d.record_id,
        detail: { document: d.document ?? '', ...textDetail(d.detail) },
      })),
    ] satisfies Finding[],
  };
}

/**
 * A module cannot rebuild the text of a record whose parts are gone, and stops with an error. For
 * the check that is the worst case of a changed record, not a reason to give no report.
 */
async function readPayloads(
  tx: TenantTx,
  serializer: ChainSerializer,
  ids: readonly string[],
): Promise<{
  readonly payloads: Awaited<ReturnType<ChainSerializer['payloads']>>;
  readonly unreadable: ReadonlyMap<string, string>;
}> {
  const unreadable = new Map<string, string>();
  try {
    return { payloads: await serializer.payloads(tx, ids), unreadable };
  } catch {
    // Looked at one by one below.
  }
  const payloads = new Map<string, ChainRecord['payload']>();
  for (const id of ids) {
    try {
      for (const [key, value] of await serializer.payloads(tx, [id])) payloads.set(key, value);
    } catch (error) {
      // Throws when the database itself failed: then nothing is known about the record.
      await tx.$queryRaw`SELECT 1`;
      unreadable.set(id, (error instanceof Error ? error.message : String(error)).slice(0, 200));
    }
  }
  return { payloads, unreadable };
}

/** Rebuilds the text of each row and compares it with the text that was hashed. */
async function compareRows(
  tx: TenantTx,
  deps: Pick<Deps, 'serializers'>,
  page: readonly Prisma.IscaChainEntryGetPayload<object>[],
): Promise<Finding[]> {
  const findings: Finding[] = [];
  for (const serializer of deps.serializers) {
    const entries = page.filter((e) => e.recordType === serializer.type);
    if (entries.length === 0) continue;
    const { payloads, unreadable } = await readPayloads(
      tx,
      serializer,
      entries.map((e) => e.recordId),
    );
    for (const e of entries) {
      const problem = unreadable.get(e.recordId);
      if (problem !== undefined) {
        findings.push({
          code: 'ROW_MISMATCH',
          sequenceNo: e.sequenceNo.toString(),
          recordType: e.recordType.toLowerCase(),
          recordId: e.recordId,
          detail: {
            ...(e.documentNumber ? { document: e.documentNumber } : {}),
            field: '',
            expected: '',
            found: problem,
          },
        });
      }
      const payload = payloads.get(e.recordId);
      // A missing row is reported once, by the database check.
      if (!payload) continue;
      const rebuilt = canonicalize(payload);
      if (rebuilt === e.canonicalText) continue;
      findings.push({
        code: 'ROW_MISMATCH',
        sequenceNo: e.sequenceNo.toString(),
        recordType: e.recordType.toLowerCase(),
        recordId: e.recordId,
        detail: {
          ...(e.documentNumber ? { document: e.documentNumber } : {}),
          ...firstDifference(e.canonicalText, rebuilt),
        },
      });
    }
  }
  return findings;
}

/** A signature says which device made a record. Servers sign their seals instead. */
function checkSignatures(
  chain: Chain,
  page: readonly Prisma.IscaChainEntryGetPayload<object>[],
): Finding[] {
  const key = publicKeyOf(chain.node.publicKey);
  return page
    .filter((e) =>
      e.signature === null
        ? chain.node.kind === 'VAN_DEVICE'
        : !signatureIsValid(key, Buffer.from(e.recordHash, 'utf8'), e.signature),
    )
    .map((e) => ({
      code: 'SIGNATURE_INVALID',
      sequenceNo: e.sequenceNo.toString(),
      recordType: e.recordType.toLowerCase(),
      recordId: e.recordId,
      detail: e.documentNumber ? { document: e.documentNumber } : {},
    }));
}

/**
 * Checks one chain from its first entry to the head it has when the check begins. Each page
 * is its own transaction, so a long chain never holds one open and sales go on meanwhile.
 */
async function walk(deps: Deps, target: Target, chain: Chain, found: Findings): Promise<void> {
  const verifier = new ChainVerifier({ chainId: chain.id, genesis: chain.genesisHash });
  let after = 0n;
  for (;;) {
    const page = await deps.db.withTenant(target, async (tx) => {
      const entries = await tx.iscaChainEntry.findMany({
        where: { chainId: chain.id, sequenceNo: { gt: after, lte: chain.headSequenceNo } },
        orderBy: { sequenceNo: 'asc' },
        take: PAGE,
      });
      return { entries, rows: await compareRows(tx, deps, entries) };
    });
    for (const e of page.entries) found.add(verifier.check(toEntry(e)));
    found.add(page.rows);
    found.add(checkSignatures(chain, page.entries));
    const last = page.entries.at(-1);
    if (!last || page.entries.length < PAGE) break;
    after = last.sequenceNo;
  }
  found.add(
    verifier.finish({
      chainId: chain.id,
      sequenceNo: chain.headSequenceNo.toString(),
      recordHash: chain.headHash,
    }),
  );
}

export type StoredReport = Prisma.ChainVerificationGetPayload<object>;

/** Checks every chain of a company and stores one report for each. Repairs nothing. */
export async function verifyCompany(
  deps: Deps,
  target: Target,
  run: { readonly now: Date; readonly userId: string | null },
): Promise<StoredReport[]> {
  const scope = { tenantId: target.tenantId };
  const before = await deps.db.withTenant(scope, async (tx) => {
    // The chains are read first: what is validated from here on is left to the next check.
    const chains = await tx.iscaChain.findMany({
      where: { dossierId: target.dossierId },
      include: { node: true },
      orderBy: { id: 'asc' },
    });
    return {
      chains,
      rows: await auditRows(tx, deps, target),
      seals: await checkSeals(tx, target.tenantId),
      rulesets: await deps.rulesetDefects(tx),
    };
  });
  // A report belongs to a chain, so without one there is nothing to write it on. Records without
  // a chain are no new company, but one whose chain was removed.
  if (before.chains.length === 0 && before.rows.hasRecords) {
    throw new AppError('audit.chain_missing');
  }
  const known = new Set(before.chains.map((c) => c.id));
  const reports: Prisma.ChainVerificationCreateManyInput[] = [];
  for (const [index, chain] of before.chains.entries()) {
    const found = new Findings();
    await walk(deps, target, chain, found);
    found.add(
      before.rows.byChain
        // A row that names no known chain is reported with the company's first one.
        .filter((r) =>
          r.chainId !== null && known.has(r.chainId) ? r.chainId === chain.id : index === 0,
        )
        // Validated after the chains were read.
        .filter((r) => BigInt(r.finding.sequenceNo ?? 0) <= chain.headSequenceNo)
        .map((r) => r.finding),
    );
    found.add(before.seals.byChain.get(chain.id) ?? []);
    if (index === 0) {
      found.add([...before.rows.ofCompany, ...before.seals.own, ...before.rulesets]);
    }
    reports.push({
      tenantId: target.tenantId,
      dossierId: target.dossierId,
      chainId: chain.id,
      fromSequenceNo: chain.headSequenceNo === 0n ? 0n : 1n,
      toSequenceNo: chain.headSequenceNo,
      result: found.count === 0 ? 'VALID' : 'BROKEN',
      firstBrokenSequenceNo: found.firstBroken,
      findings: found.kept as unknown as Prisma.InputJsonValue,
      findingsCount: found.count,
      comparedTypes: deps.serializers.map((s): $Enums.ChainRecordType => s.type).sort(),
      runById: run.userId,
      createdAt: run.now,
    });
  }
  return deps.db.withTenant(scope, (tx) =>
    tx.chainVerification.createManyAndReturn({ data: reports }),
  );
}
