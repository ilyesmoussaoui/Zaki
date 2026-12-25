import type { UPLOAD_TYPES } from '@zaki/contracts';

type UploadType = (typeof UPLOAD_TYPES)[number];

const starts = (bytes: Uint8Array, ...signature: number[]) =>
  signature.every((byte, i) => bytes[i] === byte);
const latin1 = (bytes: Uint8Array, from: number, to: number) =>
  Buffer.from(bytes.subarray(from, to)).toString('latin1');

/** Finds the type from the content. Null for anything a user may not add. */
export function detectType(bytes: Uint8Array, name: string): UploadType | null {
  if (bytes.length === 0) return null;
  if (latin1(bytes, 0, 5) === '%PDF-') return 'application/pdf';
  if (starts(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png';
  if (starts(bytes, 0xff, 0xd8, 0xff)) return 'image/jpeg';
  if (latin1(bytes, 0, 4) === 'RIFF' && latin1(bytes, 8, 12) === 'WEBP') return 'image/webp';
  if (starts(bytes, 0x50, 0x4b, 0x03, 0x04)) {
    // A workbook names its main part in the archive's directory. Other archives are refused.
    return Buffer.from(bytes).includes('xl/workbook.xml')
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : null;
  }
  // Machines export text in several encodings, but never with these control characters.
  const isText = bytes.every((b) => b >= 0x20 || b === 0x09 || b === 0x0a || b === 0x0d);
  if (!isText) return null;
  // A page or a drawing with a script inside is text as well.
  if (/^\W{0,40}<(!doctype|html|svg|\?xml|script)/i.test(latin1(bytes, 0, 200))) return null;
  return /\.csv$/i.test(name) ? 'text/csv' : 'text/plain';
}
