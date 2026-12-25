import type { PlatformTx, TenantTx } from '../../platform/database/index.js';

type Tx = PlatformTx | TenantTx;

export interface Position {
  readonly tenantId: string;
  readonly nodeId: string;
  readonly seq: bigint;
  readonly hash: string;
  readonly bundleHash: string | null;
}

const toPosition = (row: {
  tenantId: string;
  nodeId: string;
  lastSeq: bigint;
  lastHash: string;
  bundleHash: string | null;
}): Position => ({
  tenantId: row.tenantId,
  nodeId: row.nodeId,
  seq: row.lastSeq,
  hash: row.lastHash,
  bundleHash: row.bundleHash,
});

/** Batches of one customer are sealed, or applied, one after another. */
export async function lockPosition(tx: Tx, tenantId: string): Promise<Position | null> {
  await tx.$queryRaw`
    SELECT 1 AS locked FROM replication_tenants WHERE tenant_id = ${tenantId}::uuid FOR NO KEY UPDATE`;
  const row = await tx.replicationTenant.findUnique({ where: { tenantId } });
  return row && toPosition(row);
}

export async function movePosition(
  tx: Tx,
  tenantId: string,
  to: { readonly seq: bigint; readonly hash: string },
): Promise<void> {
  await tx.replicationTenant.update({
    where: { tenantId },
    data: { lastSeq: to.seq, lastHash: to.hash },
  });
}

/** Names the server that writes for a customer, from its first batch. */
export async function startPosition(
  tx: Tx,
  row: {
    readonly mode: 'SOURCE' | 'REPLICA';
    readonly tenantId: string;
    readonly nodeId: string;
    readonly seq: bigint;
    readonly hash: string;
    readonly bundleHash: string | null;
    readonly now: Date;
  },
): Promise<void> {
  await tx.$executeRaw`
    INSERT INTO replication_tenants (tenant_id, mode, node_id, last_seq, last_hash, bundle_hash, last_contact_at)
    VALUES (${row.tenantId}::uuid, ${row.mode}::replication_mode, ${row.nodeId}::uuid, ${row.seq}, ${row.hash}, ${row.bundleHash}, ${row.now})
    ON CONFLICT (tenant_id) DO UPDATE SET mode = excluded.mode, node_id = excluded.node_id, last_seq = excluded.last_seq,
      last_hash = excluded.last_hash, bundle_hash = excluded.bundle_hash, last_contact_at = excluded.last_contact_at,
      report = NULL, started_xid = pg_current_xact_id(), updated_at = excluded.last_contact_at`;
}

/** The only customer of a local server. Null before its activation. */
export async function ownPosition(tx: PlatformTx): Promise<Position | null> {
  const row = await tx.replicationTenant.findFirst({ where: { mode: 'SOURCE' } });
  return row && toPosition(row);
}

/** Another one after any restore, even of a backup made a second ago, and on any other machine. */
export async function databaseId(tx: Tx): Promise<string> {
  const [row] = await tx.$queryRaw<{ id: string }[]>`
    SELECT (SELECT system_identifier FROM pg_control_system())::text || '/' || oid::text AS id
    FROM pg_database WHERE datname = current_database()`;
  if (!row) throw new Error('The database does not know itself');
  return row.id;
}

/** Text of the next batch, or null when nothing is ready. The changes leave the log. */
export async function sealChanges(
  tx: TenantTx,
  tenantId: string,
  max: number,
): Promise<{ payload: string; changes: number } | null> {
  const [row] = await tx.$queryRaw<{ payload: string | null; change_count: number | null }[]>`
    SELECT payload, change_count FROM zaki_seal_changes(${tenantId}::uuid, ${max}::int)`;
  return row?.payload ? { payload: row.payload, changes: row.change_count ?? 0 } : null;
}

export async function applyChanges(
  tx: TenantTx,
  tenantId: string,
  payload: string,
): Promise<number> {
  const [row] = await tx.$queryRaw<{ n: number }[]>`
    SELECT zaki_apply_changes(${tenantId}::uuid, ${payload}::jsonb) AS n`;
  await tx.$executeRaw`
    INSERT INTO replication_files (tenant_id, file_id)
    SELECT ${tenantId}::uuid, (c.value -> 'r' ->> 'id')::uuid
      FROM jsonb_array_elements(${payload}::jsonb) c
     WHERE c.value ->> 't' = 'stored_files' AND c.value ->> 'o' = 'I'
    ON CONFLICT DO NOTHING`;
  return row?.n ?? 0;
}

// Copying a customer's records ----------------------------------------------------------

/** True once no transaction is left that could still write what was allowed before. */
export async function isSettled(tx: Tx, tenantId: string): Promise<boolean> {
  const [row] = await tx.$queryRaw<{ settled: boolean }[]>`
    SELECT started_xid < pg_snapshot_xmin(pg_current_snapshot()) AS settled
      FROM replication_tenants WHERE tenant_id = ${tenantId}::uuid`;
  return row?.settled ?? false;
}

export async function replicatedTables(tx: Tx): Promise<string[]> {
  const rows = await tx.$queryRaw<{ name: string }[]>`SELECT zaki_replicated_tables() AS name`;
  return rows.map((row) => row.name);
}

/** `after` and the returned key are JSON text of the primary key. */
export async function readRows(
  tx: Tx,
  tenantId: string,
  table: string,
  after: string | null,
): Promise<{ rows: string; lastKey: string } | null> {
  const [row] = await tx.$queryRaw<{ row_list: string | null; last_key: string | null }[]>`
    SELECT row_list, last_key::text AS last_key
      FROM zaki_read_rows(${tenantId}::uuid, ${table}, ${after}::jsonb)`;
  return row?.row_list && row.last_key ? { rows: row.row_list, lastKey: row.last_key } : null;
}

export async function loadRows(
  tx: PlatformTx,
  tenantId: string,
  table: string,
  rows: string,
): Promise<number> {
  const [row] = await tx.$queryRaw<{ n: number }[]>`
    SELECT zaki_load_rows(${tenantId}::uuid, ${table}, ${rows}::jsonb) AS n`;
  return row?.n ?? 0;
}

/**
 * Checks a loaded copy: every link between rows leads somewhere, and every hash chain is whole.
 * Returns the names of what is wrong.
 */
export async function defectsOf(tx: Tx, tenantId: string): Promise<string[]> {
  const links = await tx.$queryRaw<{ name: string }[]>`
    SELECT constraint_name AS name FROM zaki_broken_links(${tenantId}::uuid)`;
  const chains = await tx.$queryRaw<{ name: string }[]>`
    SELECT 'chain ' || c.id AS name
      FROM isca_chains c
      LEFT JOIN LATERAL (
        SELECT count(*) AS n, max(e.sequence_no) AS last_no,
               (array_agg(e.record_hash ORDER BY e.sequence_no DESC))[1] AS last_hash,
               bool_and(e.linked AND e.payload_hash = encode(sha256(convert_to(e.canonical_text, 'UTF8')), 'hex')) AS whole
          FROM (SELECT x.*, x.prev_hash = lag(x.record_hash, 1, c.genesis_hash::bpchar) OVER (ORDER BY x.sequence_no) AS linked
                  FROM isca_chain_entries x
                 WHERE x.tenant_id = c.tenant_id AND x.dossier_id = c.dossier_id AND x.chain_id = c.id) e
      ) e ON true
     WHERE c.tenant_id = ${tenantId}::uuid
       AND NOT (c.head_sequence_no = e.n AND e.n = coalesce(e.last_no, 0)
                AND c.head_hash = coalesce(e.last_hash, c.genesis_hash) AND coalesce(e.whole, true))`;
  return [...links, ...chains].map((row) => row.name);
}

// The vendor's rows ---------------------------------------------------------------------

export async function readVendorRows(
  tx: PlatformTx,
  tenantId: string,
): Promise<{ rows: string; basis: string; rulesets: string[] }> {
  const [found] = await tx.$queryRaw<{ row_list: string; basis: string }[]>`
    SELECT row_list, basis FROM zaki_vendor_rows(${tenantId}::uuid)`;
  if (!found) throw new Error('zaki_vendor_rows returned nothing');
  const rulesets = await tx.$queryRaw<{ text: string }[]>`SELECT zaki_ruleset_texts() AS text`;
  return { rows: found.row_list, basis: found.basis, rulesets: rulesets.map((r) => r.text) };
}

export async function applyVendorRows(
  tx: PlatformTx,
  tenantId: string,
  content: { readonly rows: string; readonly rulesets: readonly string[] },
): Promise<void> {
  for (const ruleset of content.rulesets) {
    await tx.$queryRaw`SELECT zaki_apply_ruleset(${ruleset}::jsonb) AS changed`;
  }
  await tx.$queryRaw`SELECT zaki_apply_vendor_rows(${tenantId}::uuid, ${content.rows}::jsonb)::text AS done`;
}

// State ---------------------------------------------------------------------------------

export async function waiting(
  tx: Tx,
  tenantId: string,
): Promise<{ changes: number; files: number }> {
  const [row] = await tx.$queryRaw<{ changes: bigint; files: bigint }[]>`
    SELECT (SELECT count(*) FROM replication_log WHERE tenant_id = ${tenantId}::uuid)
           + (SELECT coalesce(sum(change_count), 0) FROM replication_batches
               WHERE tenant_id = ${tenantId}::uuid AND acknowledged_at IS NULL) AS changes,
           (SELECT count(*) FROM replication_files WHERE tenant_id = ${tenantId}::uuid) AS files`;
  return { changes: Number(row?.changes ?? 0n), files: Number(row?.files ?? 0n) };
}

export async function databaseBytes(tx: Tx): Promise<number> {
  const [row] = await tx.$queryRaw<{ size: bigint }[]>`
    SELECT pg_database_size(current_database()) AS size`;
  return Number(row?.size ?? 0n);
}
