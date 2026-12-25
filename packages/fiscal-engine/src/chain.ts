import { canonicalize, sha256Hex, type CanonicalValue } from './canonical.js';

/** Formulas of fiscal-dz.md, section 4. No secret: anyone can check a chain. */
const CHAIN = 'ZAKI-ISCA-1';
const SEAL = 'ZAKI-SEAL-1';

const joined = (...parts: readonly string[]) => sha256Hex(parts.join('\n'));

export interface ChainIdentity {
  readonly tenantId: string;
  readonly dossierId: string;
  readonly nodeId: string;
  readonly chainId: string;
}

export const chainGenesis = (c: ChainIdentity): string =>
  joined(CHAIN, 'GENESIS', c.tenantId, c.dossierId, c.nodeId, c.chainId);

export interface RecordToHash {
  readonly chainId: string;
  /** Plain digits. */
  readonly sequenceNo: string;
  readonly prevHash: string;
  /** Lower case, for example `sales_document`. */
  readonly recordType: string;
  readonly recordId: string;
  /** UTC with milliseconds, `2027-01-04T08:15:30.120Z`. */
  readonly occurredAt: string;
  readonly payloadHash: string;
}

export const recordHash = (r: RecordToHash): string =>
  joined(
    CHAIN,
    r.chainId,
    r.sequenceNo,
    r.prevHash,
    r.recordType,
    r.recordId,
    r.occurredAt,
    r.payloadHash,
  );

export interface ChainEntry {
  readonly sequenceNo: string;
  readonly recordType: string;
  readonly recordId: string;
  readonly occurredAt: string;
  readonly canonicalText: string;
  readonly payloadHash: string;
  readonly prevHash: string;
  readonly recordHash: string;
}

/** Builds the entry that follows `prev`. */
export function nextEntry(
  prev: { readonly chainId: string; readonly sequenceNo: string; readonly recordHash: string },
  record: {
    readonly recordType: string;
    readonly recordId: string;
    readonly occurredAt: string;
    readonly payload: CanonicalValue;
  },
): ChainEntry {
  const canonicalText = canonicalize(record.payload);
  const payloadHash = sha256Hex(canonicalText);
  const sequenceNo = (BigInt(prev.sequenceNo) + 1n).toString();
  const { recordType, recordId, occurredAt } = record;
  const base = { sequenceNo, recordType, recordId, occurredAt, payloadHash };
  return {
    ...base,
    canonicalText,
    prevHash: prev.recordHash,
    recordHash: recordHash({ ...base, chainId: prev.chainId, prevHash: prev.recordHash }),
  };
}

// --- Seals ------------------------------------------------------------------------------

export interface ChainHead {
  readonly chainId: string;
  readonly sequenceNo: string;
  readonly recordHash: string;
}

export const sealGenesis = (tenantId: string): string => joined(SEAL, 'GENESIS', tenantId);

export const headsText = (heads: readonly ChainHead[]): string =>
  canonicalize(
    [...heads]
      .sort((a, b) => (a.chainId < b.chainId ? -1 : 1))
      .map((h) => ({
        chain_id: h.chainId,
        record_hash: h.recordHash,
        sequence_no: h.sequenceNo,
      })),
  );

export const sealHash = (s: {
  readonly tenantId: string;
  readonly sealNo: string;
  readonly prevSealHash: string;
  readonly sealedAt: string;
  readonly headsHash: string;
}): string => joined(SEAL, s.tenantId, s.sealNo, s.prevSealHash, s.sealedAt, s.headsHash);

// --- Verifier ---------------------------------------------------------------------------

export type FindingCode =
  | 'SEQ_GAP'
  | 'SEQ_DUP'
  | 'PREV_MISMATCH'
  | 'PAYLOAD_MISMATCH'
  | 'RECORD_MISMATCH'
  | 'HEAD_MISMATCH'
  | 'ROW_MISMATCH'
  | 'ROW_MISSING'
  | 'ROW_UNCHAINED'
  | 'NUMBER_GAP'
  | 'DATE_REGRESSION'
  | 'RULESET_MISMATCH'
  | 'SEAL_MISMATCH'
  | 'SIGNATURE_INVALID'
  | 'TOTALS_MISMATCH';

export interface Finding {
  readonly code: FindingCode;
  /** Position in the chain, when the defect has one. */
  readonly sequenceNo: string | null;
  readonly recordType: string | null;
  readonly recordId: string | null;
  /** Expected and found values, or a document number. */
  readonly detail: Readonly<Record<string, string>>;
}

/**
 * Checks entries one at a time, in chain order, so a chain of any length needs constant
 * memory. It never repairs anything.
 */
export class ChainVerifier {
  readonly #chainId: string;
  #sequenceNo: bigint;
  #hash: string;
  checked = 0;

  constructor(start: { readonly chainId: string; readonly genesis: string } | ChainHead) {
    this.#chainId = start.chainId;
    this.#sequenceNo = 'genesis' in start ? 0n : BigInt(start.sequenceNo);
    this.#hash = 'genesis' in start ? start.genesis : start.recordHash;
  }

  check(entry: ChainEntry): Finding[] {
    const findings: Finding[] = [];
    const add = (code: FindingCode, expected: string, found: string) =>
      findings.push({
        code,
        sequenceNo: entry.sequenceNo,
        recordType: entry.recordType,
        recordId: entry.recordId,
        detail: { expected, found },
      });
    const position = BigInt(entry.sequenceNo);
    const wanted = this.#sequenceNo + 1n;
    if (position !== wanted) {
      add(position < wanted ? 'SEQ_DUP' : 'SEQ_GAP', `${wanted}`, entry.sequenceNo);
    }
    if (entry.prevHash !== this.#hash) add('PREV_MISMATCH', this.#hash, entry.prevHash);
    const payloadHash = sha256Hex(entry.canonicalText);
    if (entry.payloadHash !== payloadHash) add('PAYLOAD_MISMATCH', payloadHash, entry.payloadHash);
    const expected = recordHash({ ...entry, chainId: this.#chainId });
    if (entry.recordHash !== expected) add('RECORD_MISMATCH', expected, entry.recordHash);
    this.#sequenceNo = position;
    this.#hash = entry.recordHash;
    this.checked += 1;
    return findings;
  }

  /** After the last entry: a chain cut at its end still has an unbroken beginning. */
  finish(head: ChainHead): Finding[] {
    const found = `${this.#sequenceNo}:${this.#hash}`;
    const expected = `${head.sequenceNo}:${head.recordHash}`;
    if (found === expected) return [];
    return [
      {
        code: 'HEAD_MISMATCH',
        sequenceNo: head.sequenceNo,
        recordType: null,
        recordId: null,
        detail: { expected, found },
      },
    ];
  }
}
