import { Decimal } from 'decimal.js';
import { encode } from 'uqr';

/** What the QR code of a validated document proves, contracts.md section 7. */
export interface PrintedProof {
  readonly sellerNif: string;
  readonly number: string;
  readonly issueDate: string;
  readonly totalTtc: string;
  readonly sequenceNo: string;
  readonly recordHash: string;
}

const PREFIX = 'ZAKI1';

/**
 * `ZAKI1|NIF|number|date|total|sequence|hash`. Capitals and a short alphabet keep the code
 * small enough to scan from a thermal ticket. The total always has two decimals.
 */
export function encodeProof(proof: PrintedProof): string {
  const fields = [
    proof.sellerNif,
    proof.number,
    proof.issueDate,
    new Decimal(proof.totalTtc).toFixed(2),
    proof.sequenceNo,
    proof.recordHash,
  ];
  if (fields.some((field) => field.includes('|'))) throw new TypeError('A proof field contains |');
  return [PREFIX, ...fields].join('|');
}

/** Reads a scanned code. `null` when it is not one of ours. */
export function parseProof(scanned: string): PrintedProof | null {
  const match =
    /^ZAKI1\|([^|]*)\|([^|]+)\|(\d{4}-\d{2}-\d{2})\|(-?\d{1,14}\.\d{2})\|(\d+)\|([0-9a-f]{64})$/.exec(
      scanned.trim(),
    );
  if (!match) return null;
  const [, sellerNif, number, issueDate, totalTtc, sequenceNo, recordHash] = match;
  // The expression above has six groups, and all of them took part.
  if (!sellerNif && sellerNif !== '') return null;
  if (!number || !issueDate || !totalTtc || !sequenceNo || !recordHash) return null;
  return { sellerNif, number, issueDate, totalTtc, sequenceNo, recordHash };
}

/** First 16 characters in fours, for people: `9f3c 41ab 77e0 d25c`. */
export const shortHash = (hash: string): string =>
  (hash.slice(0, 16).match(/.{4}/g) ?? []).join(' ');

/** An SVG drawn as one path, so it stays sharp at any size. */
export function proofQrSvg(proof: PrintedProof, label: string): string {
  const { data, size } = encode(encodeProof(proof), { ecc: 'M', border: 0 });
  let path = '';
  data.forEach((row, y) => {
    for (let x = 0; x < size; x += 1) {
      if (!row[x]) continue;
      const start = x;
      while (x < size && row[x]) x += 1;
      path += `M${start.toString()} ${y.toString()}h${(x - start).toString()}v1h-${(x - start).toString()}z`;
    }
  });
  const box = size.toString();
  return `<svg class="zk-qr" role="img" aria-label="${label}" viewBox="0 0 ${box} ${box}" shape-rendering="crispEdges"><path d="${path}"/></svg>`;
}
